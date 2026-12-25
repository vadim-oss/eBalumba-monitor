import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { RagQualityStatus, UnderstandingRunStatus } from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { qualifiedTable } from '../database/sql/qualified-table';
import { toPgVectorLiteral } from '../ai/embeddings/embedding-vector';
import { RagExperience } from './entities/rag-experience.entity';
import { RagShadowEvaluation } from './entities/rag-shadow-evaluation.entity';
import {
  RagWorkerDeferral,
  RagWorkerStage,
} from './entities/rag-worker-deferral.entity';
import { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import {
  currentRagCompatibility,
  RAG_LEXICAL_SIMILARITY_THRESHOLD,
  type RagVersionMetadata,
} from './rag.constants';
import type { VerifiedExperienceHit } from './verified-experience-hit';
import {
  hybridSearchQuery,
  vectorCandidateLimit,
  vectorSearchQuery,
  type RagSearchTables,
  type VectorSearchInput,
} from './rag-experience.search-query';
import { reciprocalRankFusion } from './reciprocal-rank-fusion';

export interface VerifiedExperienceSearch {
  embedding: number[];
  topK?: number;
  excludeExperienceId?: string;
  excludeMessageUnderstandingRunId?: string;
  sourceEmojiScopeRequired?: boolean;
  sourceNamespace?: string | null;
  sourceEmojiSignature?: string | null;
}

export interface HybridExperienceSearch extends VerifiedExperienceSearch {
  /** Canonical (placeholder) text of the current message; see `hybridSearchQuery`. */
  queryText: string;
}

type VerifiedHitRow = {
  experienceId: string;
  score: string | number;
  claimSkeleton: unknown;
  locationPlaceholders: unknown;
  resolvedClaims: unknown;
  processingPath: string;
  messageUnderstandingRunId: string;
  rawMessageId: string;
  storageSourceId: string;
  originalSourceId: string | null;
  originalExternalMessageId: string | null;
  qualityStatus: string;
  messageDecision: string | null;
  messageClass: string | null;
  sourceNamespace: string | null;
  sourceEmojiTokens: string[] | null;
  sourceEmojiSignature: string | null;
} & Required<RagVersionMetadata>;

export type HybridHitRow = VerifiedHitRow & {
  vectorRank: string | number | null;
  lexicalRank: string | number | null;
  lexicalSimilarity: string | number | null;
};

/**
 * Backlog filter over the joined `deferral` row: never deferred, or its retry
 * time has come (database clock, see `RagWorkerDeferralRepository`).
 */
const DEFERRAL_DUE =
  '(deferral.next_attempt_at IS NULL OR deferral.next_attempt_at <= now())';

/**
 * Sets `hnsw.ef_search` for the current transaction to the k-NN over-fetch
 * of `topK` (never below the pgvector default of 40): an HNSW index scan
 * returns at most `ef_search` rows.
 */
async function setHnswSearchWidth(
  manager: EntityManager,
  topK: number,
): Promise<void> {
  await manager.query("SELECT set_config('hnsw.ef_search', $1, true)", [
    String(Math.max(HNSW_DEFAULT_EF_SEARCH, vectorCandidateLimit(topK))),
  ]);
}

/** pgvector's default `hnsw.ef_search`. */
const HNSW_DEFAULT_EF_SEARCH = 40;

/**
 * Read side of the experience corpus: retrieval of VERIFIED neighbours (the
 * SQL lives in `rag-experience.search-query.ts`), lookups by run or dataset
 * identity, and the capture / shadow backlogs of the background worker.
 * Nothing here writes.
 */
@Injectable()
export class RagExperienceQueryRepository {
  constructor(
    @InjectRepository(RagExperience)
    private readonly experiences: Repository<RagExperience>,
    @InjectRepository(MessageUnderstandingRun)
    private readonly runs: Repository<MessageUnderstandingRun>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly appConfig: AppConfig,
  ) {}

  /** Number of VERIFIED rows Local RAG can learn from (all providers and versions). */
  countVerified(): Promise<number> {
    return this.experiences
      .createQueryBuilder('experience')
      .where('experience.qualityStatus = :quality', {
        quality: RagQualityStatus.VERIFIED,
      })
      .getCount();
  }

  /**
   * Cosine top-k over the retrievable VERIFIED rows, one per source message.
   * The HNSW search width is raised for this transaction to the k-NN
   * over-fetch, so the index returns that many candidates.
   */
  async searchVerifiedExperience(
    input: VerifiedExperienceSearch,
  ): Promise<VerifiedExperienceHit[]> {
    const search = this.searchInput(input);
    const query = vectorSearchQuery(this.searchTables(), search);
    const rows = await this.dataSource.transaction(async (manager) => {
      await setHnswSearchWidth(manager, search.topK);
      return manager.query<VerifiedHitRow[]>(query.text, query.values);
    });
    return rows.map(verifiedHitOfRow);
  }

  /**
   * Hybrid top-k over the same rows as `searchVerifiedExperience`: the cosine
   * top-k and the `pg_trgm` top-k of `queryText` against `canonical_text`,
   * fused by reciprocal rank fusion (k = 60). The trigram threshold and the
   * HNSW search width are set for this transaction only, so the `%` operator
   * and both indexes apply them.
   * Every hit keeps its cosine similarity as `score`.
   */
  async searchHybrid(
    input: HybridExperienceSearch,
  ): Promise<VerifiedExperienceHit[]> {
    const search = this.searchInput(input);
    const query = hybridSearchQuery(this.searchTables(), {
      ...search,
      queryText: input.queryText,
    });
    const rows = await this.dataSource.transaction(async (manager) => {
      await manager.query(
        "SELECT set_config('pg_trgm.similarity_threshold', $1, true)",
        [String(RAG_LEXICAL_SIMILARITY_THRESHOLD)],
      );
      await setHnswSearchWidth(manager, search.topK);
      return manager.query<HybridHitRow[]>(query.text, query.values);
    });
    return fuseHybridRows(rows, search.topK);
  }

  findByUnderstandingRunId(
    messageUnderstandingRunId: string,
  ): Promise<RagExperience | null> {
    return this.experiences.findOne({
      where: { messageUnderstandingRunId },
    });
  }

  /**
   * Completed runs not yet captured. Runs without snapshot text are left out:
   * capture skips them for good, and under the batch limit they would hold the
   * head of the queue forever. Runs whose capture is deferred to a later
   * `next_attempt_at` are left out too.
   */
  async findCompletedRunIdsWithoutExperience(limit: number): Promise<string[]> {
    const rows = await this.runs
      .createQueryBuilder('run')
      .leftJoin(
        RagExperience,
        'experience',
        'experience.message_understanding_run_id = run.id',
      )
      .leftJoin(
        RagWorkerDeferral,
        'deferral',
        'deferral.message_understanding_run_id = run.id AND deferral.stage = :captureStage',
        { captureStage: RagWorkerStage.CAPTURE },
      )
      .where('run.status = :status', {
        status: UnderstandingRunStatus.COMPLETED,
      })
      .andWhere('run.supersededAt IS NULL')
      .andWhere('experience.id IS NULL')
      // Mirrors the capture text check: normalizedText, else text, non-empty strings.
      .andWhere(
        `((jsonb_typeof(run.current_message_snapshot -> 'normalizedText') = 'string'
            AND run.current_message_snapshot ->> 'normalizedText' <> '')
          OR (jsonb_typeof(run.current_message_snapshot -> 'text') = 'string'
            AND run.current_message_snapshot ->> 'text' <> ''))`,
      )
      .andWhere(DEFERRAL_DUE)
      .orderBy('run.createdAt', 'ASC')
      .limit(limit)
      .select('run.id', 'id')
      .getRawMany<{ id: string }>();
    return rows.map((row) => row.id);
  }

  /**
   * Live captured messages that have never been shadow-evaluated. Labeled
   * corpus rows (stored by the corpus bootstrap or a dataset import, so they
   * carry a `dataset_row_id`) are left out: evaluating the corpus against
   * itself would only mix self-matches into the live metrics. Evaluation is
   * once per message: a new corpus revision, gate config or evaluator version
   * does not bring a message back (corpus-wide checks are rag:shadow:replay).
   * Runs whose shadow evaluation is deferred to a later `next_attempt_at`
   * are left out.
   */
  async findRunIdsNeedingShadowEvaluation(limit: number): Promise<string[]> {
    const rows = await this.experiences
      .createQueryBuilder('experience')
      .leftJoin(
        RagWorkerDeferral,
        'deferral',
        'deferral.message_understanding_run_id = experience.message_understanding_run_id AND deferral.stage = :shadowStage',
        { shadowStage: RagWorkerStage.SHADOW },
      )
      .where((outer) => {
        const evaluated = outer
          .subQuery()
          .select('1')
          .from(RagShadowEvaluation, 'evaluation')
          .where(
            'evaluation.message_understanding_run_id = experience.message_understanding_run_id',
          )
          .getQuery();
        return `NOT EXISTS ${evaluated}`;
      })
      .andWhere('experience.datasetRowId IS NULL')
      .andWhere(DEFERRAL_DUE)
      .orderBy('experience.createdAt', 'ASC')
      .limit(limit)
      .select('experience.messageUnderstandingRunId', 'id')
      .getRawMany<{ id: string }>();
    return rows.map((row) => row.id);
  }

  private searchInput(input: VerifiedExperienceSearch): VectorSearchInput {
    return {
      embedding: toPgVectorLiteral(input.embedding),
      topK: input.topK ?? this.appConfig.rag.topK(),
      excludeExperienceId: input.excludeExperienceId,
      excludeMessageUnderstandingRunId: input.excludeMessageUnderstandingRunId,
      sourceEmojiScopeRequired: input.sourceEmojiScopeRequired,
      sourceNamespace: input.sourceNamespace,
      sourceEmojiSignature: input.sourceEmojiSignature,
      embeddingProvider: this.appConfig.ai.embeddingProviderName(),
      versions: currentRagCompatibility({
        embeddingModel: this.appConfig.ai.embeddingModel(),
        embeddingDimensions: this.appConfig.ai.embeddingDimensions(),
      }),
    };
  }

  private searchTables(): RagSearchTables {
    return {
      experiences: qualifiedTable(this.dataSource, 'rag_experiences'),
      runs: qualifiedTable(this.dataSource, 'message_understanding_runs'),
      rawMessages: qualifiedTable(this.dataSource, 'raw_messages'),
    };
  }
}

/**
 * Orders the rows of `hybridSearchQuery` by reciprocal rank fusion of their
 * vector and lexical ranks (vector first on a tie) and keeps the first
 * `topK`. Pure.
 */
export function fuseHybridRows(
  rows: readonly HybridHitRow[],
  topK: number,
): VerifiedExperienceHit[] {
  const byId = new Map(rows.map((row) => [row.experienceId, row]));
  const ranking = (rank: (row: HybridHitRow) => number | null) =>
    rows
      .filter((row) => rank(row) != null)
      .sort((left, right) => (rank(left) ?? 0) - (rank(right) ?? 0))
      .map((row) => row.experienceId);
  const fused = reciprocalRankFusion([
    ranking((row) => nullableNumber(row.vectorRank)),
    ranking((row) => nullableNumber(row.lexicalRank)),
  ]);
  return fused.slice(0, topK).flatMap((item) => {
    const row = byId.get(item.id);
    if (!row) {
      return [];
    }
    return [
      {
        ...verifiedHitOfRow(row),
        hybrid: {
          fusedScore: item.score,
          vectorRank: item.ranks[0] ?? null,
          lexicalRank: item.ranks[1] ?? null,
          lexicalSimilarity: nullableNumber(row.lexicalSimilarity),
        },
      },
    ];
  });
}

function nullableNumber(value: string | number | null): number | null {
  return value == null ? null : Number(value);
}

function verifiedHitOfRow(row: VerifiedHitRow): VerifiedExperienceHit {
  return {
    experienceId: row.experienceId,
    score: Number(row.score),
    claimSkeleton: row.claimSkeleton,
    locationPlaceholders: row.locationPlaceholders,
    resolvedClaims: row.resolvedClaims,
    processingPath: row.processingPath,
    messageDecision: row.messageDecision,
    messageClass: row.messageClass,
    // The search SQL already filters on these; the integrity filter checks
    // them again (defense in depth).
    versions: {
      embeddingModel: row.embeddingModel,
      embeddingDimensions: row.embeddingDimensions,
      embeddingVersion: row.embeddingVersion,
      canonicalizerVersion: row.canonicalizerVersion,
      contextRepresentationVersion: row.contextRepresentationVersion,
      skeletonVersion: row.skeletonVersion,
      schemaVersion: row.schemaVersion,
    },
    provenance: {
      messageUnderstandingRunId: row.messageUnderstandingRunId,
      rawMessageId: row.rawMessageId,
      sourceId: row.originalSourceId ?? row.storageSourceId,
      storageSourceId: row.storageSourceId,
      originalExternalMessageId: row.originalExternalMessageId,
      qualityStatus: row.qualityStatus,
      sourceNamespace: row.sourceNamespace,
      sourceEmojiTokens: Array.isArray(row.sourceEmojiTokens)
        ? row.sourceEmojiTokens
        : [],
      sourceEmojiSignature: row.sourceEmojiSignature,
    },
  };
}
