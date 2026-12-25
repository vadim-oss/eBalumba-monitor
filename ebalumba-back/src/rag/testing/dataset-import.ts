import { DataSource, IsNull, Repository } from 'typeorm';
import { AppConfig } from '../../common/config/app-config.service';
import { Source } from '../../source/entities/source.entity';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { MessageUnderstandingRun } from '../../processing/entities/message-understanding-run.entity';
import { RagExperience } from '../entities/rag-experience.entity';
import { SourceType } from '../../common/enums';
import { currentRagCompatibility } from '../rag.constants';
import {
  assertEmbeddingMetadata,
  assertManifestEmbeddingMetadata,
  currentEmbeddingMetadata,
} from '../dataset/embedding-metadata';
import { RagExperienceWriteRepository } from '../rag-experience.write.repository';
import {
  RagExperiencePromotionRepository,
  type DatasetQualitySyncResult,
} from '../rag-experience.promotion.repository';
import {
  RagIntegrityViolationError,
  RETRACTED_NOT_REPROMOTED,
} from '../verified-promotion-policy';
import {
  DatasetValidationGate,
  countReasons,
} from '../dataset/dataset-integrity-gate';
import { MessageLevelLabelError } from '../dataset/message-level-label';
import { RagCorpusRevisionService } from '../rag-corpus-revision.service';
import { datasetText } from '../dataset/dataset-value';
import {
  candidateExperienceInput,
  datasetIdentityOf,
  datasetRowOrigin,
  decisionConfidenceOf,
  importQuality,
  importSplit,
  messageLevelOf,
  rawMessageFields,
  understandingRunFields,
  type DatasetQualityUpdate,
  type DatasetRowOrigin,
} from './dataset-import.rows';
import {
  embeddedDatasetRows,
  labeledDatasetRows,
  readLabeledDatasetManifest,
  writeLabeledDatasetManifest,
  type LabeledDatasetManifest,
} from '../dataset/labeled-dataset';

export interface DatasetImportReport {
  created: number;
  reused: number;
  promoted: number;
  demoted: number;
  skipped: number;
  corpusRevision: number;
  /** Warning codes of promoted rows; warnings never block promotion. */
  integrityWarnings: DatasetQualitySyncResult['integrityWarnings'];
  /** Retracted experiences left as they are although the dataset says VERIFIED. */
  skippedRetracted: DatasetQualitySyncResult['skippedRetracted'];
}

/**
 * Spec helper, imported only by specs: the labeled-dataset importer. A
 * reviewed labeled dataset directory (see labeled-dataset.ts) becomes part of
 * the RAG corpus in the test database. Every embedded row becomes a source, raw message, understanding run and CANDIDATE experience
 * bound to the dataset identity; the quality sync then promotes reviewed
 * VERIFIED rows through the verified-promotion integrity policy in one corpus
 * revision. GOLDEN_HOLDOUT rows are stored but never retrievable.
 * Re-importing the same dataset is idempotent. The pg integration specs build
 * corpora with precise revisions and qualities through it, and
 * `rag:corpus:revalidate` reconciles a dataset directory against the database
 * by the identity it stores; the application seeds its own corpus with
 * `CorpusBootstrapService`.
 */
export class RagDatasetImportService {
  private readonly sources: Repository<Source>;
  private readonly raws: Repository<RawMessage>;
  private readonly runs: Repository<MessageUnderstandingRun>;
  private readonly experiences: Repository<RagExperience>;

  constructor(
    dataSource: DataSource,
    private readonly experienceWrites: RagExperienceWriteRepository,
    private readonly promotions: RagExperiencePromotionRepository,
    private readonly corpus: RagCorpusRevisionService,
    private readonly appConfig: AppConfig,
  ) {
    this.sources = dataSource.getRepository(Source);
    this.raws = dataSource.getRepository(RawMessage);
    this.runs = dataSource.getRepository(MessageUnderstandingRun);
    this.experiences = dataSource.getRepository(RagExperience);
  }

  async importFromDirectory(input: {
    datasetDir: string;
  }): Promise<DatasetImportReport> {
    const { datasetDir } = input;
    const manifest = await readLabeledDatasetManifest(datasetDir);
    if (manifest.reviewed !== true) {
      throw new Error('Import refused: dataset is not reviewed.');
    }
    const expected = currentRagCompatibility({
      embeddingModel: this.appConfig.ai.embeddingModel(),
      embeddingDimensions: this.appConfig.ai.embeddingDimensions(),
    });
    const metadata = currentEmbeddingMetadata({
      embeddingProvider: this.appConfig.ai.embeddingProviderName(),
      embeddingModel: expected.embeddingModel,
      embeddingDimensions: expected.embeddingDimensions,
    });
    assertManifestEmbeddingMetadata(manifest, metadata);
    return this.importRows(datasetDir, manifest, metadata);
  }

  private async importRows(
    datasetDir: string,
    manifest: LabeledDatasetManifest,
    metadata: ReturnType<typeof currentEmbeddingMetadata>,
  ): Promise<DatasetImportReport> {
    await assertImportableRows(datasetDir, metadata);
    const updates: DatasetQualityUpdate[] = [];
    const report = emptyImportReport(await this.corpus.currentRevision());
    for await (const row of labeledDatasetRows(datasetDir)) {
      if (!Array.isArray(row.embedding)) {
        report.skipped += 1;
        continue;
      }
      updates.push(await this.importRow(row, manifest, report));
    }
    const synced = await this.syncQualities(updates, report.created);
    report.promoted = synced.promoted;
    report.demoted = synced.demoted;
    report.corpusRevision = synced.revision;
    report.integrityWarnings = synced.integrityWarnings;
    report.skippedRetracted = synced.skippedRetracted;
    await writeLabeledDatasetManifest(datasetDir, {
      ...manifest,
      corpusRevision: synced.revision,
    });
    return report;
  }

  /** Reuses or inserts the row's experience and counts it in the report. */
  private async importRow(
    row: Record<string, unknown>,
    manifest: LabeledDatasetManifest,
    report: DatasetImportReport,
  ): Promise<DatasetQualityUpdate> {
    const existing = await this.experiences.findOne({
      where: {
        datasetVersion: manifest.datasetVersion,
        sourceDumpHash: manifest.sourceDumpHash,
        datasetRowId: String(row.id),
      },
    });
    const datasetSplit = importSplit(row);
    const quality = {
      qualityStatus: importQuality(row, true),
      datasetSplit,
      ...messageLevelOf(row),
      decisionConfidence: decisionConfidenceOf(row),
    };
    if (existing) {
      report.reused += 1;
      return { id: existing.id, ...quality };
    }
    const created = await this.insertCandidate(row, manifest, datasetSplit);
    report.created += 1;
    return { id: created.id, ...quality };
  }

  private async syncQualities(
    updates: DatasetQualityUpdate[],
    createdCandidates: number,
  ): Promise<DatasetQualitySyncResult> {
    try {
      return await this.promotions.syncImportedDatasetQualities(updates);
    } catch (error) {
      // The sync transaction was rolled back; rows inserted before it stay
      // CANDIDATE, and the error says so.
      if (error instanceof RagIntegrityViolationError) {
        throw new DatasetImportIntegrityError(error.operation, error, {
          sideEffects: { createdCandidates },
        });
      }
      throw error;
    }
  }

  private async insertCandidate(
    row: Record<string, unknown>,
    manifest: LabeledDatasetManifest,
    datasetSplit: string | null,
  ): Promise<{ id: string; datasetSplit: string | null }> {
    const origin = datasetRowOrigin(row);
    const source = await this.ensureDatasetSource(
      manifest,
      origin.originalSourceId,
    );
    const raw = await this.ensureRawMessage(row, manifest, origin, source.id);
    const run = await this.ensureUnderstandingRun(
      row,
      manifest,
      origin,
      raw.id,
    );
    const saved = await this.experienceWrites.saveCandidateFromUnderstandingRun(
      candidateExperienceInput(row, manifest, origin, {
        runId: run.id,
        rawMessageId: raw.id,
        sourceId: source.id,
      }),
    );
    await this.experienceWrites.bindDatasetIdentity(
      saved.id,
      datasetIdentityOf(row, manifest, origin, datasetSplit),
    );
    return { id: saved.id, datasetSplit };
  }

  private async ensureRawMessage(
    row: Record<string, unknown>,
    manifest: LabeledDatasetManifest,
    origin: DatasetRowOrigin,
    sourceId: string,
  ): Promise<RawMessage> {
    const existing = await this.raws.findOne({
      where: {
        sourceId,
        externalMessageId: origin.originalExternalMessageId,
      },
    });
    return (
      existing ??
      this.raws.save(
        this.raws.create(rawMessageFields(row, manifest, origin, sourceId)),
      )
    );
  }

  private async ensureUnderstandingRun(
    row: Record<string, unknown>,
    manifest: LabeledDatasetManifest,
    origin: DatasetRowOrigin,
    rawMessageId: string,
  ): Promise<MessageUnderstandingRun> {
    const existing = await this.runs.findOne({
      where: { rawMessageId, supersededAt: IsNull() },
    });
    return (
      existing ??
      this.runs.save(
        this.runs.create(
          understandingRunFields(row, manifest, origin, rawMessageId),
        ),
      )
    );
  }

  private async ensureDatasetSource(
    manifest: LabeledDatasetManifest,
    originalSourceId: string,
  ): Promise<Source> {
    const externalId = datasetSourceExternalId({
      datasetVersion: manifest.datasetVersion,
      sourceDumpHash: manifest.sourceDumpHash,
      originalSourceId,
    });
    const existing = await this.sources.findOne({
      where: { type: SourceType.DATASET, externalId },
    });
    if (existing) {
      return existing;
    }
    return this.sources.save(
      this.sources.create({
        name: `dataset-${originalSourceId}`,
        type: SourceType.DATASET,
        externalId,
        enabled: true,
        trustWeight: 0.5,
      }),
    );
  }
}

/**
 * Only embedded rows are imported; this whole pre-pass finishes before the
 * first insert or update.
 */
async function assertImportableRows(
  datasetDir: string,
  metadata: ReturnType<typeof currentEmbeddingMetadata>,
): Promise<void> {
  const gate = new DatasetValidationGate();
  for await (const row of embeddedDatasetRows(datasetDir)) {
    assertEmbeddingMetadata(row, metadata, `row ${datasetText(row.id)}`);
    gate.inspectRow(row);
  }
  assertDatasetGateValid(gate);
}

/**
 * The import pre-pass verdict: integrity failures win (with the message-level
 * counts of the same pass); a label-only problem throws MessageLevelLabelError.
 */
export function assertDatasetGateValid(gate: DatasetValidationGate): void {
  const report = gate.report();
  if (report.status === 'INTEGRITY_VIOLATIONS') {
    throw new DatasetImportIntegrityError(
      'dataset-import',
      report.integrity,
      report.messageLevel.length > 0
        ? { messageLevelCounts: countReasons(report.messageLevel) }
        : {},
    );
  }
  if (report.status === 'MESSAGE_LEVEL_VIOLATIONS') {
    throw new MessageLevelLabelError('import', report.messageLevel);
  }
}

/**
 * An import refused by integrity validation, with what the same pass found
 * and what the import had already written before the refusal.
 */
export class DatasetImportIntegrityError extends RagIntegrityViolationError {
  constructor(
    operation: string,
    report: ConstructorParameters<typeof RagIntegrityViolationError>[1],
    readonly extra: {
      /** Message-level violations found in the same pass, by reason. */
      messageLevelCounts?: Record<string, number>;
      /** Rows the import created before its sync was refused. */
      sideEffects?: { createdCandidates: number };
    },
  ) {
    super(operation, report);
    this.name = 'DatasetImportIntegrityError';
    const parts = [this.message.replace(/ Nothing was written\.$/, '')];
    if (extra.messageLevelCounts) {
      parts.push(
        `Message-level label violations in the same pass: ${JSON.stringify(extra.messageLevelCounts)}.`,
      );
    }
    parts.push(
      extra.sideEffects
        ? `Nothing was promoted; ${extra.sideEffects.createdCandidates} row(s) created by this run stay CANDIDATE and are reused by the next import.`
        : 'Nothing was written.',
    );
    this.message = parts.join(' ');
  }
}

function emptyImportReport(corpusRevision: number): DatasetImportReport {
  return {
    created: 0,
    reused: 0,
    promoted: 0,
    demoted: 0,
    skipped: 0,
    corpusRevision,
    integrityWarnings: {},
    skippedRetracted: {
      count: 0,
      reason: RETRACTED_NOT_REPROMOTED,
      ids: [],
    },
  };
}

/** External id of the DATASET source that holds one original source's rows of a dataset. */
export function datasetSourceExternalId(input: {
  datasetVersion: string;
  sourceDumpHash: string;
  originalSourceId: string;
}): string {
  return `dataset:${input.datasetVersion}:${input.sourceDumpHash}:${input.originalSourceId}`;
}
