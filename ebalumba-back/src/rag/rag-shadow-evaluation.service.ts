import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { EMBEDDING_PROVIDER } from '../common/tokens';
import { AppConfig } from '../common/config/app-config.service';
import {
  RagShadowGateDecision,
  isRagAcceptedActionable,
} from '../common/enums';
import type { EmbeddingProvider } from '../ai/interfaces/embedding.provider';
import { serializeError } from '../common/logging/error-serialize';
import { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import { RagExperienceQueryRepository } from './rag-experience.query.repository';
import { RagShadowEvaluation } from './entities/rag-shadow-evaluation.entity';
import { RagShadowMetricsService } from './rag-shadow-metrics.service';
import {
  RagLocalResolutionService,
  type LocalResolutionQuery,
  type LocalResolutionResult,
} from './rag-local-resolution.service';
import { RagExperience } from './entities/rag-experience.entity';
import { compareResolvedClaims } from './rag-claim-comparison';
import {
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_EMBEDDING_VERSION,
} from './rag.constants';
import {
  ResolvedClaimSchema,
  type ResolvedClaim,
} from '../ai/schemas/resolved-claim.schema';
import type { LocationPlaceholderMapping } from './claim-skeleton';

export interface ShadowEvaluationInput {
  understandingRunId: string;
  experienceId?: string;
  canonicalText: string;
  queryContextRepresentation?: string;
  queryContextRepresentationVersion?: string | null;
}

export interface ShadowQuery {
  run: MessageUnderstandingRun | null;
  experience: RagExperience | null;
  referenceClaims: ResolvedClaim[];
  query: LocalResolutionQuery;
}

export interface ShadowComputation {
  run: MessageUnderstandingRun | null;
  experience: RagExperience | null;
  locationPlaceholders: LocationPlaceholderMapping;
  referenceClaims: ResolvedClaim[];
  resolved: LocalResolutionResult;
  comparison: { exactMatch: boolean | null; mismatchReasons: string[] };
}

/**
 * Live retrieval for a shadow evaluation was unavailable (the embedding
 * provider or the database failed). Nothing is stored; the background worker
 * defers the run and evaluates it again later.
 */
export class ShadowRetrievalUnavailableError extends Error {
  constructor(
    readonly understandingRunId: string,
    readonly reasons: string[],
  ) {
    super(
      `Shadow retrieval unavailable for run ${understandingRunId}: ${reasons.join(', ')}`,
    );
    this.name = 'ShadowRetrievalUnavailableError';
  }
}

@Injectable()
export class RagShadowEvaluationService {
  private readonly logger = new Logger(RagShadowEvaluationService.name);

  constructor(
    @InjectRepository(MessageUnderstandingRun)
    private readonly runs: Repository<MessageUnderstandingRun>,
    @InjectRepository(RagShadowEvaluation)
    private readonly evaluations: Repository<RagShadowEvaluation>,
    private readonly experiences: RagExperienceQueryRepository,
    private readonly metrics: RagShadowMetricsService,
    private readonly local: RagLocalResolutionService,
    @Inject(EMBEDDING_PROVIDER)
    private readonly embeddings: EmbeddingProvider,
    private readonly appConfig: AppConfig,
  ) {}

  /**
   * Shadow-evaluates a message once: against the live corpus as it is when the
   * message is captured. A later corpus revision, gate config or evaluator
   * version does not re-evaluate it; corpus-wide checks are the manual
   * rag:shadow:replay and rag:eval. When retrieval is unavailable nothing is
   * stored, the attempt is counted as unavailable in the shadow metrics and
   * `ShadowRetrievalUnavailableError` is thrown, so the worker retries the
   * run after its deferral delay.
   */
  async evaluateForRun(
    input: ShadowEvaluationInput,
  ): Promise<RagShadowEvaluation | null> {
    if (!this.appConfig.rag.shadowRetrievalEnabled()) {
      return null;
    }
    const existing = await this.latestEvaluation(input.understandingRunId);
    if (existing) {
      return existing;
    }
    const startedAt = Date.now();
    const computation = await this.computeForRun(input);
    const corpusRevision = computation.resolved.corpusRevision;
    const decision = computation.resolved.decision;
    if (
      decision === RagShadowGateDecision.UNAVAILABLE ||
      corpusRevision === null
    ) {
      this.metrics.recordUnavailable();
      throw new ShadowRetrievalUnavailableError(
        input.understandingRunId,
        computation.resolved.reasons,
      );
    }
    const durationMs = Date.now() - startedAt;
    const row = this.evaluationRow(
      input,
      computation,
      corpusRevision,
      durationMs,
    );
    try {
      const saved = await this.evaluations.save(row);
      this.recordCompleted(input, computation, saved, {
        decision,
        durationMs,
      });
      return saved;
    } catch (error) {
      if (isUniqueViolation(error)) {
        // A concurrent pass stored this message first.
        return this.latestEvaluation(input.understandingRunId);
      }
      this.logger.warn(
        JSON.stringify({
          event: 'rag_shadow_evaluation_unavailable',
          understandingRunId: input.understandingRunId,
          error: serializeError(error),
        }),
      );
      throw error;
    }
  }

  private latestEvaluation(
    understandingRunId: string,
  ): Promise<RagShadowEvaluation | null> {
    return this.evaluations.findOne({
      where: { messageUnderstandingRunId: understandingRunId },
      order: { createdAt: 'DESC' },
    });
  }

  private evaluationRow(
    input: ShadowEvaluationInput,
    { experience, resolved, referenceClaims, comparison }: ShadowComputation,
    corpusRevision: number,
    durationMs: number,
  ): RagShadowEvaluation {
    return this.evaluations.create({
      messageUnderstandingRunId: input.understandingRunId,
      queryExperienceId: experience?.id ?? input.experienceId ?? null,
      evaluatorVersion: resolved.evaluatorVersion,
      corpusRevision,
      embeddingProvider: this.embeddings.name,
      embeddingModel: this.appConfig.ai.embeddingModel(),
      embeddingRevision: RAG_EMBEDDING_VERSION,
      embeddingDimensions: this.appConfig.ai.embeddingDimensions(),
      gateConfigHash: resolved.gateConfigHash,
      neighbors: resolved.neighbors,
      retrievalMode: resolved.retrievalMode,
      skeletonConsensus: resolved.skeletonConsensus,
      candidateClaims: resolved.claims,
      gateDecision: resolved.decision,
      gateReasons: resolved.reasons,
      conflictingSkeletonMargin: resolved.conflictingSkeletonMargin,
      referenceClaims,
      exactMatch: comparison.exactMatch,
      mismatchReasons: comparison.mismatchReasons,
      durationMs,
      queryContextRepresentation: resolved.contextRepresentation,
      queryContextRepresentationVersion:
        input.queryContextRepresentationVersion ||
        experience?.contextRepresentationVersion ||
        RAG_CONTEXT_REPRESENTATION_VERSION,
    });
  }

  private recordCompleted(
    input: ShadowEvaluationInput,
    { resolved, comparison }: ShadowComputation,
    saved: RagShadowEvaluation,
    {
      decision,
      durationMs,
    }: {
      decision: Exclude<
        RagShadowGateDecision,
        RagShadowGateDecision.UNAVAILABLE
      >;
      durationMs: number;
    },
  ): void {
    this.metrics.record({
      decision,
      exactMatch: comparison.exactMatch,
      reasons: resolved.reasons,
      scores: resolved.neighbors.map((item) => item.score),
      neighbourCount: resolved.neighbors.length,
      conflictingSkeletonMargin: resolved.conflictingSkeletonMargin,
      durationMs,
      integrity: resolved.integrity,
    });
    // One per captured message; the stored evaluation and the shadow
    // metrics insight carry the same facts.
    this.logger.debug(
      JSON.stringify({
        event: 'rag_shadow_evaluation_completed',
        evaluationId: saved.id,
        understandingRunId: input.understandingRunId,
        gateDecision: resolved.decision,
        exactMatch: comparison.exactMatch,
        retrievalMode: resolved.retrievalMode,
        corpusRevision: resolved.corpusRevision,
        durationMs,
      }),
    );
  }

  /**
   * Runs live Local RAG for a captured message (excluding itself) and compares
   * the candidate with the stored validated claims. Writes nothing.
   */
  async computeForRun(
    input: ShadowEvaluationInput,
  ): Promise<ShadowComputation> {
    const shadow = await this.queryForRun(input);
    const resolved = await this.local.resolve(shadow.query);
    return {
      run: shadow.run,
      experience: shadow.experience,
      locationPlaceholders: shadow.query.locationPlaceholders,
      referenceClaims: shadow.referenceClaims,
      resolved,
      comparison: compareWithReference(
        resolved,
        shadow.referenceClaims,
        shadow.query,
      ),
    };
  }

  /**
   * The Local RAG query live resolution would have built for a captured
   * message, from its run snapshots and stored experience, with the message
   * itself excluded from retrieval.
   */
  async queryForRun(input: ShadowEvaluationInput): Promise<ShadowQuery> {
    const run = await this.runs.findOne({
      where: { id: input.understandingRunId },
    });
    const experience = await this.experiences.findByUnderstandingRunId(
      input.understandingRunId,
    );
    const referenceClaims = this.referenceClaimsOf(
      input.understandingRunId,
      run?.resolvedClaims,
    );
    const query = this.local.queryFromSnapshots({
      currentMessageSnapshot: run?.currentMessageSnapshot,
      extractionSnapshot: run?.extractionSnapshot,
      replyContextSnapshot: run?.replyContextSnapshot,
      locationPlaceholders: experience?.locationPlaceholders ?? {},
      contextRepresentation:
        input.queryContextRepresentation ||
        experience?.contextRepresentation ||
        input.canonicalText,
      excludeExperienceId: experience?.id,
      excludeMessageUnderstandingRunId: input.understandingRunId,
    });
    return { run, experience, referenceClaims, query };
  }

  /**
   * The persisted claims of the run as the comparison reference; a jsonb
   * value that does not parse as claims compares as no claims (logged).
   */
  private referenceClaimsOf(
    understandingRunId: string,
    stored: unknown,
  ): ResolvedClaim[] {
    const parsed = ResolvedClaimSchema.array().safeParse(stored ?? []);
    if (parsed.success) {
      return parsed.data;
    }
    this.logger.warn(
      JSON.stringify({
        event: 'rag_shadow_reference_claims_invalid',
        understandingRunId,
        issues: parsed.error.issues.length,
      }),
    );
    return [];
  }
}

function compareWithReference(
  resolved: LocalResolutionResult,
  referenceClaims: ResolvedClaim[],
  query: LocalResolutionQuery,
): ShadowComputation['comparison'] {
  return isRagAcceptedActionable(resolved.decision)
    ? compareResolvedClaims({
        candidate: resolved.claims,
        reference: referenceClaims,
        candidatePlaceholders: query.locationPlaceholders,
        referencePlaceholders: query.locationPlaceholders,
      })
    : { exactMatch: null, mismatchReasons: [] };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    typeof error.driverError === 'object' &&
    error.driverError != null &&
    'code' in error.driverError &&
    (error.driverError as { code?: string }).code === '23505'
  );
}
