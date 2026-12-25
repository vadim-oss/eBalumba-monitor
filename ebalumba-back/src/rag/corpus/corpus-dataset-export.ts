import { mkdir, writeFile } from 'fs/promises';
import { join } from 'path';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AppConfig } from '../../common/config/app-config.service';
import { qualifiedTable } from '../../database/sql/qualified-table';
import { RagDatasetQuality, RagQualityStatus } from '../../common/enums';
import {
  LABELED_DATASET_ROWS,
  LABELED_DATASET_SCHEMA_VERSION,
  writeLabeledDatasetManifest,
} from '../dataset/labeled-dataset';
import { RagCorpusRevisionService } from '../rag-corpus-revision.service';
import { RagLocalResolutionService } from '../rag-local-resolution.service';
import { asRecord } from '../rag-snapshot-fields';
import {
  RAG_CANONICALIZER_VERSION,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_DATASET_SPLIT_CORPUS,
  RAG_DATASET_SPLIT_GOLDEN,
  RAG_EMBEDDING_VERSION,
} from '../rag.constants';

/** Dataset version of an export; the rows keep their own dataset identity. */
export const LIVE_CORPUS_EXPORT_VERSION = 'live-corpus-export';

interface ExportSqlRow {
  experience: Record<string, unknown>;
  embedding: string;
  current: unknown;
  extraction: unknown;
  reply: unknown;
  claims: unknown;
}

/**
 * Writes the live dataset corpus (active VERIFIED rows and GOLDEN_HOLDOUT
 * rows, current runs only) as a labeled dataset directory (see
 * labeled-dataset.ts), so the offline evaluators (`rag:eval <dir>`,
 * `rag:eval:what-if`) score exactly the data `rag:eval --golden` scores live.
 * Stored vectors are exported as they are; nothing is re-embedded. Reads
 * only.
 */
@Injectable()
export class CorpusDatasetExporter {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly local: RagLocalResolutionService,
    private readonly corpus: RagCorpusRevisionService,
    private readonly appConfig: AppConfig,
  ) {}

  async exportTo(dir: string): Promise<{ rows: number; golden: number }> {
    const rows = (await this.loadRows()).map((row) => this.datasetRow(row));
    const corpusRevision = await this.corpus.currentRevision();
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, LABELED_DATASET_ROWS),
      rows.map((row) => `${JSON.stringify(row)}\n`).join(''),
      'utf8',
    );
    await writeLabeledDatasetManifest(dir, {
      datasetVersion: LIVE_CORPUS_EXPORT_VERSION,
      sourceDumpHash: `corpus-revision-${corpusRevision}`,
      schemaVersion: LABELED_DATASET_SCHEMA_VERSION,
      embeddingProvider: this.appConfig.ai.embeddingProviderName(),
      embeddingModel: this.appConfig.ai.embeddingModel(),
      embeddingRevision: RAG_EMBEDDING_VERSION,
      embeddingDimensions: this.appConfig.ai.embeddingDimensions(),
      contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
      canonicalizerVersion: RAG_CANONICALIZER_VERSION,
      reviewed: true,
      createdAt: new Date().toISOString(),
      corpusRevision,
      gateConfig: null,
    });
    return {
      rows: rows.length,
      golden: rows.filter(
        (row) => row.quality === RagDatasetQuality.GOLDEN_HOLDOUT,
      ).length,
    };
  }

  private loadRows(): Promise<ExportSqlRow[]> {
    return this.dataSource.query<ExportSqlRow[]>(
      `SELECT to_jsonb(e) - 'embedding' AS experience,
              e.embedding::text AS embedding,
              r.current_message_snapshot AS current,
              r.extraction_snapshot AS extraction,
              r.reply_context_snapshot AS reply,
              r.resolved_claims AS claims
       FROM ${qualifiedTable(this.dataSource, 'rag_experiences')} e
       INNER JOIN ${qualifiedTable(this.dataSource, 'message_understanding_runs')} r
         ON r.id = e.message_understanding_run_id AND r.superseded_at IS NULL
       WHERE e.dataset_version IS NOT NULL
         AND e.retracted_at IS NULL
         AND e.embedding_provider = $1
         AND e.embedding_model = $2
         AND (e.quality_status = $3 OR e.dataset_split = $4)
       ORDER BY e.dataset_row_id, e.id`,
      [
        this.appConfig.ai.embeddingProviderName(),
        this.appConfig.ai.embeddingModel(),
        RagQualityStatus.VERIFIED,
        RAG_DATASET_SPLIT_GOLDEN,
      ],
    );
  }

  /** One dataset row in the shape the offline eval reads. */
  private datasetRow(row: ExportSqlRow): Record<string, unknown> {
    const e = row.experience;
    const current = asRecord(row.current);
    const extraction = asRecord(row.extraction);
    const golden = e.dataset_split === RAG_DATASET_SPLIT_GOLDEN;
    const query = this.local.queryFromSnapshots({
      currentMessageSnapshot: row.current,
      extractionSnapshot: row.extraction,
      replyContextSnapshot: row.reply,
    });
    return {
      id: e.dataset_row_id,
      clusterId: e.cluster_id,
      split: golden ? RAG_DATASET_SPLIT_GOLDEN : RAG_DATASET_SPLIT_CORPUS,
      quality: golden
        ? RagDatasetQuality.GOLDEN_HOLDOUT
        : RagDatasetQuality.VERIFIED,
      reviewed: true,
      sourceId: e.original_source_id,
      externalMessageId: e.original_external_message_id,
      text: current.text,
      normalizedText: e.normalized_text,
      family: current.family,
      familyRole: current.familyRole,
      locationMentions: mentionsOf(extraction.locationMentions),
      replyContextChain: asRecord(row.reply).items ?? [],
      locationAllowlists: {
        currentRegionIds: [...query.allowlist.currentRegionIds],
        replyItems: query.allowlist.replyItems.map((item) => ({
          rawMessageId: item.rawMessageId,
          depth: item.depth,
          regionIds: [...item.regionIds],
        })),
        defaultRegionId: query.allowlist.defaultRegionId,
      },
      defaultRegionId: current.defaultRegionId ?? null,
      contextRepresentation: e.context_representation,
      contextRepresentationVersion: e.context_representation_version,
      canonicalizerVersion: e.canonicalizer_version,
      locationPlaceholders: e.location_placeholders,
      claimSkeleton: e.claim_skeleton,
      resolvedClaims: row.claims,
      messageDecision: e.message_decision,
      messageClass: e.message_class,
      decisionConfidence: 1,
      sourceNamespace: e.source_namespace,
      sourceEmojiTokens: e.source_emoji_tokens ?? [],
      sourceEmojiSignature: e.source_emoji_signature ?? '',
      embedding: parsePgVector(row.embedding),
      embeddingProvider: e.embedding_provider,
      embeddingModel: e.embedding_model,
      embeddingDimensions: e.embedding_dimensions,
      embeddingRevision: e.embedding_version,
      datasetCreatedAt: e.dataset_created_at,
      updatedAt: e.updated_at,
    };
  }
}

/** Run-snapshot mentions with the dataset field the offline query counts. */
function mentionsOf(value: unknown): unknown[] {
  return Array.isArray(value)
    ? value.map((mention) => {
        const record = asRecord(mention);
        return { ...record, resolvedRegionId: record.regionId ?? null };
      })
    : [];
}

/** The `vector::text` form (`[0.1,0.2,...]`) as numbers. */
function parsePgVector(text: string): number[] {
  const parsed: unknown = JSON.parse(text);
  if (
    !Array.isArray(parsed) ||
    !parsed.every((item): item is number => typeof item === 'number')
  ) {
    throw new Error(`Stored embedding is not a numeric vector: ${text}`);
  }
  return parsed;
}
