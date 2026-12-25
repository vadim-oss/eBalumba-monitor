import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AppConfig } from '../../common/config/app-config.service';
import { RagQualityStatus } from '../../common/enums';
import { MessageUnderstandingRun } from '../../processing/entities/message-understanding-run.entity';
import {
  buildEvalReport,
  type EvalReport,
  type EvalReportInput,
} from '../dataset/eval-report';
import { NICKNAME_GOLDEN_FAMILY } from '../dataset/golden-families';
import {
  GoldenEvalMetrics,
  type EvalDetail,
} from '../dataset/eval-report.metrics';
import {
  LabeledDatasetRowSchema,
  type LabeledDatasetRow,
} from '../dataset/labeled-dataset';
import { messageLevelLabelViolation } from '../dataset/message-level-label';
import { RagExperience } from '../entities/rag-experience.entity';
import { RagCorpusRevisionService } from '../rag-corpus-revision.service';
import { ragGateConfigFromApp } from '../rag-gate-config';
import { RagLocalResolutionService } from '../rag-local-resolution.service';
import { RagShadowEvaluationService } from '../rag-shadow-evaluation.service';
import { asRecord, stringField } from '../rag-snapshot-fields';
import {
  RAG_DATASET_SPLIT_GOLDEN,
  RAG_EMBEDDING_VERSION,
  type RagRetrievalMode,
} from '../rag.constants';

/** What the live-corpus eval takes from its own input rather than live traffic. */
const LIVE_EVAL_INPUT_LIMITATIONS = [
  'queries are rebuilt from the stored run snapshots exactly as shadow evaluation builds them',
  'locations selected after Local RAG (ambiguity agent) are read as unresolved, as live saw them',
] as const;

export interface GoldenEvalResult {
  report: EvalReport;
  details: EvalDetail[];
}

/** The embedding space the running configuration retrieves in. */
export interface EmbeddingSpace {
  embeddingProvider: string;
  embeddingModel: string;
  embeddingDimensions: number;
}

/** One golden experience as the acceptance criteria read it. */
export interface LiveGoldenRow {
  embedding: EmbeddingSpace;
  /** The reference the row is scored against (see `goldenItemOf`). */
  item: LabeledDatasetRow;
}

type LiveEvalCounts = Pick<
  EvalReportInput,
  | 'goldenCount'
  | 'verifiedCorpusCount'
  | 'reviewedGoldenCount'
  | 'embeddingCompatible'
  | 'failReasons'
>;

/**
 * The acceptance inputs of the live eval, derived as the offline dataset scan
 * derives them: a golden row counts as reviewed when it carries a complete
 * message-level label that agrees with its claims (the dataset label rule),
 * and the embeddings are compatible when every golden row and every active
 * VERIFIED row sits in the running embedding space.
 */
export function liveEvalCounts(input: {
  golden: LiveGoldenRow[];
  verifiedCorpusCount: number;
  /** Active VERIFIED rows embedded in another provider, model or size. */
  incompatibleVerifiedCount: number;
  expected: EmbeddingSpace;
}): LiveEvalCounts {
  const reviewedGoldenCount = input.golden.filter(
    (row) => messageLevelLabelViolation(row.item) === null,
  ).length;
  const embeddingCompatible =
    input.incompatibleVerifiedCount === 0 &&
    input.golden.every((row) =>
      sameEmbeddingSpace(row.embedding, input.expected),
    );
  const checks: Array<[boolean, string]> = [
    [input.golden.length === 0, 'goldenCount=0'],
    [input.verifiedCorpusCount === 0, 'verifiedCorpusCount=0'],
    [reviewedGoldenCount === 0, 'no_manually_reviewed_golden'],
    [!embeddingCompatible, 'incompatible_embedding_metadata'],
  ];
  return {
    goldenCount: input.golden.length,
    verifiedCorpusCount: input.verifiedCorpusCount,
    reviewedGoldenCount,
    embeddingCompatible,
    failReasons: checks
      .filter(([failed]) => failed)
      .map(([, reason]) => reason),
  };
}

function sameEmbeddingSpace(left: EmbeddingSpace, right: EmbeddingSpace) {
  return (
    left.embeddingProvider === right.embeddingProvider &&
    left.embeddingModel === right.embeddingModel &&
    left.embeddingDimensions === right.embeddingDimensions
  );
}

/**
 * rag:eval --golden: every GOLDEN_HOLDOUT experience in the database is
 * resolved against the live VERIFIED corpus through the live path (the
 * shadow-evaluation query of its run, retrieval in the requested mode,
 * integrity filter, consensus gate) and scored against its reviewed label. Golden rows are
 * never retrievable and their clusters never reach the corpus, so a holdout
 * cannot find itself. Reads only; no LLM.
 */
@Injectable()
export class CorpusGoldenEvaluator {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly shadow: RagShadowEvaluationService,
    private readonly local: RagLocalResolutionService,
    private readonly corpus: RagCorpusRevisionService,
    private readonly appConfig: AppConfig,
  ) {}

  /**
   * Scores the holdout with `options.retrieval`; the report records the
   * configured `CODE_REVISION` (`unknown` when unset).
   */
  async evaluate(options: {
    retrieval: RagRetrievalMode;
  }): Promise<GoldenEvalResult> {
    const gate = ragGateConfigFromApp(this.appConfig);
    const expected = this.embeddingSpace();
    const golden = await this.goldenExperiences();
    const metrics = new GoldenEvalMetrics(gate.candidateLimit);
    const datasetVersions = new Set<string>();
    const rows: LiveGoldenRow[] = [];
    for (const experience of golden) {
      datasetVersions.add(experience.datasetVersion ?? 'runtime');
      const shadow = await this.shadow.queryForRun({
        understandingRunId: experience.messageUnderstandingRunId,
        experienceId: experience.id,
        canonicalText: experience.canonicalText,
      });
      const { result, retrieved } = await this.local.resolveWithRetrieval(
        shadow.query,
        options.retrieval,
      );
      const item = goldenItemOf(experience, shadow.run);
      rows.push({ embedding: experience, item });
      metrics.record(
        item,
        shadow.query,
        retrieved.slice(0, gate.topK).map((hit) => hit.score),
        result,
      );
    }
    const counts = liveEvalCounts({
      golden: rows,
      verifiedCorpusCount: await this.verifiedCorpusCount(expected),
      incompatibleVerifiedCount: await this.incompatibleVerifiedCount(expected),
      expected,
    });
    const report = buildEvalReport(
      {
        manifest: {
          datasetVersion: [...datasetVersions].sort().join(',') || 'none',
          sourceDumpHash: '',
          embeddingModel: expected.embeddingModel,
          embeddingRevision: RAG_EMBEDDING_VERSION,
          reviewed: true,
          corpusRevision: await this.corpus.currentRevision(),
        },
        gate,
        ...counts,
      },
      metrics,
      {
        defaultGate: gate,
        embeddingCacheDir: this.appConfig.ai.embeddingCacheDir(),
        codeRevision: this.appConfig.codeRevision() || 'unknown',
      },
      false,
      LIVE_EVAL_INPUT_LIMITATIONS,
    );
    return { report, details: metrics.details };
  }

  private embeddingSpace(): EmbeddingSpace {
    return {
      embeddingProvider: this.appConfig.ai.embeddingProviderName(),
      embeddingModel: this.appConfig.ai.embeddingModel(),
      embeddingDimensions: this.appConfig.ai.embeddingDimensions(),
    };
  }

  /** Active holdout rows whose run is current, in dataset row order. */
  private goldenExperiences(): Promise<RagExperience[]> {
    return this.dataSource
      .getRepository(RagExperience)
      .createQueryBuilder('experience')
      .innerJoin(
        MessageUnderstandingRun,
        'run',
        'run.id = experience.messageUnderstandingRunId AND run.supersededAt IS NULL',
      )
      .where('experience.datasetSplit = :golden', {
        golden: RAG_DATASET_SPLIT_GOLDEN,
      })
      .andWhere('experience.retractedAt IS NULL')
      .orderBy('experience.datasetRowId', 'ASC')
      .addOrderBy('experience.id', 'ASC')
      .getMany();
  }

  /** Active VERIFIED rows in the running embedding space (provider, model, size). */
  private verifiedCorpusCount(expected: EmbeddingSpace): Promise<number> {
    return this.activeVerified()
      .andWhere('experience.embeddingProvider = :provider', {
        provider: expected.embeddingProvider,
      })
      .andWhere('experience.embeddingModel = :model', {
        model: expected.embeddingModel,
      })
      .andWhere('experience.embeddingDimensions = :dimensions', {
        dimensions: expected.embeddingDimensions,
      })
      .getCount();
  }

  /** Active VERIFIED rows the live retrieval cannot compare with the query. */
  private incompatibleVerifiedCount(expected: EmbeddingSpace): Promise<number> {
    return this.activeVerified()
      .andWhere(
        '(experience.embeddingProvider <> :provider OR experience.embeddingModel <> :model OR experience.embeddingDimensions <> :dimensions)',
        {
          provider: expected.embeddingProvider,
          model: expected.embeddingModel,
          dimensions: expected.embeddingDimensions,
        },
      )
      .getCount();
  }

  /** Active VERIFIED rows with a current run, holdout rows excluded. */
  private activeVerified() {
    return this.dataSource
      .getRepository(RagExperience)
      .createQueryBuilder('experience')
      .innerJoin(
        MessageUnderstandingRun,
        'run',
        'run.id = experience.messageUnderstandingRunId AND run.supersededAt IS NULL',
      )
      .where('experience.qualityStatus = :verified', {
        verified: RagQualityStatus.VERIFIED,
      })
      .andWhere('experience.retractedAt IS NULL')
      .andWhere(
        '(experience.datasetSplit IS NULL OR experience.datasetSplit <> :golden)',
        { golden: RAG_DATASET_SPLIT_GOLDEN },
      );
  }
}

/**
 * The reference a golden experience is scored against (its reviewed run),
 * read from the stored snapshots through the dataset row schema.
 */
function goldenItemOf(
  experience: RagExperience,
  run: MessageUnderstandingRun | null,
): LabeledDatasetRow {
  const snapshot = asRecord(run?.currentMessageSnapshot);
  const familyRole = stringField(snapshot, 'familyRole');
  const replyItems = asRecord(run?.replyContextSnapshot).items;
  return LabeledDatasetRowSchema.parse({
    id: experience.datasetRowId ?? experience.id,
    text: stringField(snapshot, 'text'),
    family: stringField(snapshot, 'family') || undefined,
    familyRole: familyRole || undefined,
    expectedUnknownMentions: NICKNAME_GOLDEN_FAMILY.find(
      (row) => row.familyRole === familyRole,
    )?.expectedUnknownMentions,
    resolvedClaims: run?.resolvedClaims ?? [],
    messageDecision: experience.messageDecision,
    messageClass: experience.messageClass,
    replyContextChain: Array.isArray(replyItems) ? replyItems : [],
  });
}
