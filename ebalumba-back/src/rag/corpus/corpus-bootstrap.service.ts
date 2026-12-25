import { randomUUID } from 'crypto';
import { readFile } from 'fs/promises';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, IsNull, type Repository } from 'typeorm';
import { AppConfig } from '../../common/config/app-config.service';
import {
  MessageOrigin,
  ProcessingStatus,
  RagQualityStatus,
  SourceType,
} from '../../common/enums';
import { LocationAliasIndexService } from '../../geo/location-alias-index.service';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { MessageUnderstandingRun } from '../../processing/entities/message-understanding-run.entity';
import { Source } from '../../source/entities/source.entity';
import { RagExperience } from '../entities/rag-experience.entity';
import { RagExperienceCaptureService } from '../rag-experience-capture.service';
import {
  RagExperiencePromotionRepository,
  type DatasetQualityUpdate,
} from '../rag-experience.promotion.repository';
import { RagExperienceWriteRepository } from '../rag-experience.write.repository';
import { RagTextCanonicalizer } from '../rag-text-canonicalizer';
import { planCorpus, type PlannedCorpusRow } from './corpus-plan';
import { datasetSplitOf } from './corpus-split';
import { corpusDatasetSourceExternalId } from './corpus-sources';
import type { CorpusSourceProfile } from './corpus-understanding';
import { loadCorpusPlanContext } from './corpus-world';
import type { CorpusRowProblem } from './labeled-message';

/** Dataset version the committed labeled-message file is stored under. */
export const DEFAULT_CORPUS_DATASET_VERSION = 'arcadia-labeled-messages';

/** The committed labeled-message file, relative to the seed directory. */
export const LABELED_MESSAGES_FILE = 'rag/labeled-messages.jsonl';

export interface CorpusBootstrapReport {
  datasetVersion: string;
  rows: number;
  train: number;
  golden: number;
  inserted: number;
  updated: number;
  unchanged: number;
  /** Stored rows of this dataset version that are absent from the file. */
  retracted: number;
  promoted: number;
  demoted: number;
  corpusRevision: number;
  integrityWarnings: Record<string, number>;
}

/** The file has invalid rows; nothing was written. */
export class CorpusValidationError extends Error {
  override readonly name = 'CorpusValidationError';

  constructor(readonly problems: CorpusRowProblem[]) {
    super(
      `${problems.length} problem(s) in the labeled-message file; nothing was written. ${problems
        .slice(0, 20)
        .map(
          (problem) =>
            `${problem.line == null ? '' : `line ${problem.line} `}${problem.id ?? ''}: ${problem.reason}`,
        )
        .join('; ')}`,
    );
  }
}

interface StoredRow {
  id: string;
  fingerprint: string | null;
}

/**
 * rag:corpus:bootstrap: turns a reviewed labeled-message file into the RAG
 * corpus. The whole file is planned first (understanding, label linking,
 * canonical context, integrity) and refused as a whole on any problem; only
 * then is each new or changed row stored as raw message, understanding run
 * and captured experience (with its document embedding), and every row's
 * quality is applied through the verified promotion policy in one corpus
 * revision: TRAIN rows become VERIFIED, GOLDEN_HOLDOUT rows stay CANDIDATE
 * with the holdout split and are never retrievable. No LLM is involved.
 *
 * Storage is per row, not one transaction: each row's capture and quality
 * sync run their own transactions. A failure while storing (an embedding
 * provider that is unavailable, a lost connection) leaves the rows before it
 * stored as CANDIDATE without a quality; the next run stores the rest and
 * applies every quality, because the file is re-read and each stored row is
 * matched by fingerprint.
 *
 * Idempotent: a row whose stored fingerprint (run, canonical context and
 * code versions) matches is left alone, a changed row gets a new run and
 * experience and its old experience is retracted, and a row removed from the
 * file is retracted.
 */
@Injectable()
export class CorpusBootstrapService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly aliasIndex: LocationAliasIndexService,
    private readonly appConfig: AppConfig,
    private readonly canonicalizer: RagTextCanonicalizer,
    private readonly capture: RagExperienceCaptureService,
    private readonly writes: RagExperienceWriteRepository,
    private readonly promotions: RagExperiencePromotionRepository,
  ) {}

  async bootstrap(input: {
    file: string;
    datasetVersion?: string;
  }): Promise<CorpusBootstrapReport> {
    const datasetVersion =
      input.datasetVersion ?? DEFAULT_CORPUS_DATASET_VERSION;
    const context = await loadCorpusPlanContext({
      dataSource: this.dataSource,
      aliasIndex: this.aliasIndex,
      appConfig: this.appConfig,
      canonicalizer: this.canonicalizer,
      datasetVersion,
    });
    const plan = await planCorpus(await readFile(input.file, 'utf8'), context);
    if (plan.problems.length > 0) {
      throw new CorpusValidationError(plan.problems);
    }
    await this.ensureDatasetSources(plan.rows, context.sources, datasetVersion);
    return this.apply(plan.rows, datasetVersion);
  }

  /** Active (not retracted) stored rows of a dataset version. */
  async storedRowCount(
    datasetVersion = DEFAULT_CORPUS_DATASET_VERSION,
  ): Promise<number> {
    return this.experiences().count({
      where: { datasetVersion, retractedAt: IsNull() },
    });
  }

  private async apply(
    rows: PlannedCorpusRow[],
    datasetVersion: string,
  ): Promise<CorpusBootstrapReport> {
    const stored = await this.storedRows(datasetVersion);
    const report = emptyReport(datasetVersion, rows);
    const updates: DatasetQualityUpdate[] = [];
    for (const planned of rows) {
      const prior = stored.get(planned.row.id);
      stored.delete(planned.row.id);
      if (prior && prior.fingerprint === planned.fingerprint) {
        report.unchanged += 1;
        updates.push(qualityUpdateOf(prior.id, planned));
        continue;
      }
      const experienceId = await this.writeRow(planned, datasetVersion);
      if (prior) {
        await this.promotions.retract(prior.id);
        report.updated += 1;
      } else {
        report.inserted += 1;
      }
      updates.push(qualityUpdateOf(experienceId, planned));
    }
    for (const removed of stored.values()) {
      await this.promotions.retract(removed.id);
      report.retracted += 1;
    }
    const synced = await this.promotions.syncImportedDatasetQualities(updates);
    report.promoted = synced.promoted;
    report.demoted = synced.demoted;
    report.corpusRevision = synced.revision;
    report.integrityWarnings = synced.integrityWarnings;
    return report;
  }

  /**
   * Active (not retracted) experiences of the dataset version, by row id,
   * with the fingerprint stored in `sourceDumpHash`.
   */
  private async storedRows(
    datasetVersion: string,
  ): Promise<Map<string, StoredRow>> {
    const rows = await this.experiences().find({
      where: { datasetVersion, retractedAt: IsNull() },
      select: { id: true, datasetRowId: true, sourceDumpHash: true },
      order: { createdAt: 'ASC' },
    });
    return new Map(
      rows.flatMap((row) =>
        row.datasetRowId
          ? [
              [
                row.datasetRowId,
                { id: row.id, fingerprint: row.sourceDumpHash },
              ] as const,
            ]
          : [],
      ),
    );
  }

  /** Raw message, a new current run, the captured experience and its identity. */
  private async writeRow(
    planned: PlannedCorpusRow,
    datasetVersion: string,
  ): Promise<string> {
    await this.upsertRawMessage(planned, datasetVersion);
    const run = await this.saveRun(planned);
    const captured = await this.capture.captureRun(run);
    if (captured.status !== 'saved') {
      throw new Error(
        `Capture of row ${planned.row.id} was skipped (${captured.reason}); rows before it are stored, run the bootstrap again once the cause is fixed.`,
      );
    }
    // The labeled file has no source dump: the row fingerprint takes the
    // dump hash slot of the dataset identity (see RagExperience.sourceDumpHash).
    await this.writes.bindDatasetIdentity(captured.id, {
      datasetVersion,
      sourceDumpHash: planned.fingerprint,
      datasetRowId: planned.row.id,
      datasetSplit: datasetSplitOf(planned.row.split),
      clusterId: planned.row.cluster,
      originalSourceId: corpusDatasetSourceExternalId(
        datasetVersion,
        planned.row.sourceExternalId,
      ),
      originalExternalMessageId: planned.row.id,
      datasetCreatedAt: new Date(),
    });
    return captured.id;
  }

  private async upsertRawMessage(
    planned: PlannedCorpusRow,
    datasetVersion: string,
  ): Promise<void> {
    const raws = this.dataSource.getRepository(RawMessage);
    const fields = {
      sourceId: planned.datasetSourceId,
      externalMessageId: planned.row.id,
      replyToExternalMessageId: planned.row.replyTo,
      text: planned.row.text,
      normalizedText: planned.normalizedText,
      textHash: planned.textHash,
      publishedAt: new Date(planned.row.publishedAt),
      processingStatus: ProcessingStatus.PROCESSED,
      ingestOrigin: MessageOrigin.BULK,
      rawPayload: {
        datasetVersion,
        datasetRowId: planned.row.id,
        sourceExternalId: planned.row.sourceExternalId,
      },
    };
    const existing = await raws.findOne({
      where: { id: planned.rawMessageId },
    });
    if (existing) {
      await raws.update(planned.rawMessageId, fields);
      return;
    }
    await raws.insert({
      id: planned.rawMessageId,
      receivedAt: new Date(),
      ...fields,
    });
  }

  /** The planned run becomes the raw message's current run. */
  private async saveRun(
    planned: PlannedCorpusRow,
  ): Promise<MessageUnderstandingRun> {
    const runs = this.dataSource.getRepository(MessageUnderstandingRun);
    const id = randomUUID();
    const previous = await runs.findOne({
      where: { rawMessageId: planned.rawMessageId, supersededAt: IsNull() },
    });
    if (previous) {
      await runs.update(previous.id, {
        supersededAt: new Date(),
        supersededByRunId: id,
      });
    }
    return runs.save(
      runs.create({
        ...planned.run,
        id,
        previousRunId: previous?.id ?? null,
      }),
    );
  }

  /**
   * One disabled DATASET source per seeded source holds its labeled messages:
   * same trust weight, default region and official flag, never ingesting.
   */
  private async ensureDatasetSources(
    rows: PlannedCorpusRow[],
    profiles: ReadonlyMap<string, CorpusSourceProfile>,
    datasetVersion: string,
  ): Promise<void> {
    const sources = this.dataSource.getRepository(Source);
    const needed = new Map(
      rows.map((row) => [row.row.sourceExternalId, row.datasetSourceId]),
    );
    for (const [externalId, id] of needed) {
      const profile = profiles.get(externalId);
      if (!profile) {
        throw new Error(
          `Planned row names a source the plan context lacks: ${externalId}`,
        );
      }
      if (await sources.findOne({ where: { id } })) {
        continue;
      }
      await sources.insert({
        id,
        name: `Labeled corpus: ${externalId}`,
        type: SourceType.DATASET,
        externalId: corpusDatasetSourceExternalId(datasetVersion, externalId),
        enabled: false,
        trustWeight: profile.trustWeight,
        defaultRegionId: profile.defaultRegionId,
        isOfficial: profile.isOfficial,
        signatures: [],
      });
    }
  }

  private experiences(): Repository<RagExperience> {
    return this.dataSource.getRepository(RagExperience);
  }
}

function qualityUpdateOf(
  id: string,
  planned: PlannedCorpusRow,
): DatasetQualityUpdate {
  return {
    id,
    qualityStatus:
      planned.row.split === 'TRAIN'
        ? RagQualityStatus.VERIFIED
        : RagQualityStatus.CANDIDATE,
    datasetSplit: datasetSplitOf(planned.row.split),
    messageDecision: planned.row.label.messageDecision,
    messageClass: planned.row.label.messageClass,
    decisionConfidence: 1,
  };
}

function emptyReport(
  datasetVersion: string,
  rows: PlannedCorpusRow[],
): CorpusBootstrapReport {
  const golden = rows.filter((row) => row.row.split === 'GOLDEN_HOLDOUT');
  return {
    datasetVersion,
    rows: rows.length,
    train: rows.length - golden.length,
    golden: golden.length,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    retracted: 0,
    promoted: 0,
    demoted: 0,
    corpusRevision: 0,
    integrityWarnings: {},
  };
}
