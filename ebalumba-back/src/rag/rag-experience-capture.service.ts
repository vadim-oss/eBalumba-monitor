import { createHash } from 'crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EMBEDDING_PROVIDER } from '../common/tokens';
import { UnderstandingRunStatus } from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import type { EmbeddingProvider } from '../ai/interfaces/embedding.provider';
import { EmbeddingUnavailableError } from '../ai/embeddings/embedding-vector';
import { serializeError } from '../common/logging/error-serialize';
import { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { RagExperienceQueryRepository } from './rag-experience.query.repository';
import {
  RagExperienceWriteRepository,
  type RagExperienceInsert,
} from './rag-experience.write.repository';
import { validateRagExperienceIntegrity } from './rag-experience-integrity';
import {
  RagTextCanonicalizer,
  type CanonicalContext,
} from './rag-text-canonicalizer';
import { canonicalContextOfRun } from './run-canonical-context';
import { asRecord, stringField } from './snapshot-record';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import {
  currentRagCompatibility,
  RAG_CANONICALIZER_VERSION,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_EMBEDDING_VERSION,
  RAG_SCHEMA_VERSION,
  RAG_SKELETON_VERSION,
} from './rag.constants';

export type RagCaptureResult =
  | {
      status: 'saved';
      id: string;
      created: boolean;
      canonicalText: string;
    }
  | { status: 'skipped'; reason: string };

/**
 * Skip reasons that a later attempt on the same run cannot change: the run
 * is gone, not completed, superseded, has no text or no pipeline version, or
 * live capture is off. Other skips (embedding unavailable or failed) are
 * transient.
 */
export const PERMANENT_CAPTURE_SKIP_REASONS: ReadonlySet<string> = new Set([
  'missing_run_id',
  'disabled',
  'run_missing',
  'status',
  'superseded',
  'empty_snapshot_text',
  'missing_pipeline_version',
]);

@Injectable()
export class RagExperienceCaptureService {
  private readonly logger = new Logger(RagExperienceCaptureService.name);

  constructor(
    @InjectRepository(MessageUnderstandingRun)
    private readonly runs: Repository<MessageUnderstandingRun>,
    private readonly experiences: RagExperienceQueryRepository,
    private readonly experienceWrites: RagExperienceWriteRepository,
    @Inject(EMBEDDING_PROVIDER)
    private readonly embeddings: EmbeddingProvider,
    private readonly appConfig: AppConfig,
    private readonly canonicalizer: RagTextCanonicalizer,
    @InjectRepository(RawMessage)
    private readonly raws: Repository<RawMessage>,
  ) {}

  async saveCandidateFromUnderstandingRun(
    runId: string | null | undefined,
  ): Promise<RagCaptureResult> {
    if (!runId) {
      return { status: 'skipped', reason: 'missing_run_id' };
    }
    if (!this.appConfig.rag.captureEnabled()) {
      return { status: 'skipped', reason: 'disabled' };
    }
    const existing = await this.experiences.findByUnderstandingRunId(runId);
    if (existing) {
      return {
        status: 'saved',
        id: existing.id,
        created: false,
        canonicalText: existing.canonicalText,
      };
    }
    const run = await this.runs.findOne({ where: { id: runId } });
    if (!run) {
      return this.skip('run_missing', runId);
    }
    return this.captureRun(run);
  }

  /**
   * Captures a loaded run as a CANDIDATE experience: canonical context,
   * document embedding, insert (idempotent per run). Unlike
   * `saveCandidateFromUnderstandingRun` it ignores the capture switch, so the
   * corpus bootstrap can write its labeled runs whatever live capture does.
   */
  async captureRun(run: MessageUnderstandingRun): Promise<RagCaptureResult> {
    const snapshot = asRecord(run.currentMessageSnapshot);
    const { normalizedText, claims, context } = canonicalContextOfRun(
      this.canonicalizer,
      run,
    );
    const unusable = this.unusableRunSkip(run, normalizedText);
    if (unusable) {
      return unusable;
    }
    const embedding = await this.embedContext(
      context.contextRepresentation,
      run.id,
    );
    if (!Array.isArray(embedding)) {
      return embedding;
    }
    const insert = this.candidateInsert({
      run,
      snapshot,
      normalizedText,
      claims,
      context,
      embedding,
      original: await this.resolveOriginalIdentity(run.rawMessageId, snapshot),
    });
    // Diagnostics only: a CANDIDATE is saved whatever the result; promotion to
    // VERIFIED re-validates the stored row.
    const integrity = this.insertIntegrity(insert);
    const result =
      await this.experienceWrites.saveCandidateFromUnderstandingRun(insert);
    this.logCaptured(run, insert, result, integrity);
    return {
      status: 'saved',
      id: result.id,
      created: result.created,
      canonicalText: context.currentCanonicalText,
    };
  }

  /** Why a loaded run cannot be captured (logged), or null when it can. */
  private unusableRunSkip(
    run: MessageUnderstandingRun,
    normalizedText: string,
  ): RagCaptureResult | null {
    if (run.status !== UnderstandingRunStatus.COMPLETED) {
      return this.skip('status', run.id, { status: run.status });
    }
    if (run.supersededAt) {
      return this.skip('superseded', run.id);
    }
    if (!normalizedText) {
      return this.skip('empty_snapshot_text', run.id);
    }
    if (!run.pipelineVersion) {
      return this.skip('missing_pipeline_version', run.id);
    }
    return null;
  }

  private skip(
    reason: string,
    runId: string,
    details: Record<string, unknown> = {},
  ): RagCaptureResult {
    this.logger.log(
      JSON.stringify({
        event: 'rag_experience_capture_skipped',
        reason,
        ...details,
        understandingRunId: runId,
      }),
    );
    return { status: 'skipped', reason };
  }

  /** The document embedding, or the logged skip when embeddings fail. */
  private async embedContext(
    contextRepresentation: string,
    runId: string,
  ): Promise<number[] | RagCaptureResult> {
    try {
      return await this.embeddings.embedDocument(contextRepresentation);
    } catch (error) {
      const reason =
        error instanceof EmbeddingUnavailableError
          ? 'embedding_unavailable'
          : 'embedding_failed';
      this.logger.warn(
        JSON.stringify({
          event: 'rag_experience_capture_skipped',
          reason,
          understandingRunId: runId,
          error: serializeError(error),
        }),
      );
      return { status: 'skipped', reason };
    }
  }

  private candidateInsert(input: {
    run: MessageUnderstandingRun;
    snapshot: Record<string, unknown>;
    normalizedText: string;
    claims: ResolvedClaim[];
    context: CanonicalContext;
    embedding: number[];
    original: {
      originalSourceId: string | null;
      originalExternalMessageId: string | null;
    };
  }): RagExperienceInsert {
    const { run, snapshot, context } = input;
    const contextRepresentation = context.contextRepresentation;
    return {
      messageUnderstandingRunId: run.id,
      rawMessageId: run.rawMessageId,
      sourceId: stringField(snapshot, 'sourceId') || run.rawMessageId,
      originalSourceId: input.original.originalSourceId,
      originalExternalMessageId: input.original.originalExternalMessageId,
      normalizedText: input.normalizedText,
      canonicalText: context.currentCanonicalText,
      contextRepresentation,
      contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
      contextHash: contextHashOf(
        contextRepresentation,
        run.replyContextSnapshot,
      ),
      embedding: input.embedding,
      locationPlaceholders: context.locationPlaceholders,
      claimSkeleton: context.claimSkeleton,
      resolvedClaims: input.claims,
      replyContextMetadata: {
        snapshot: run.replyContextSnapshot,
        canonicalItems: context.replyItems,
        contextRepresentation,
        contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
      },
      processingPath: run.processingPath,
      embeddingProvider: this.embeddings.name,
      embeddingModel: this.appConfig.ai.embeddingModel(),
      embeddingDimensions: this.appConfig.ai.embeddingDimensions(),
      embeddingVersion: RAG_EMBEDDING_VERSION,
      canonicalizerVersion: RAG_CANONICALIZER_VERSION,
      skeletonVersion: RAG_SKELETON_VERSION,
      pipelineVersion: run.pipelineVersion,
      schemaVersion: RAG_SCHEMA_VERSION,
      messageDecision: run.messageDecision ?? null,
      messageClass: run.messageClass ?? null,
      sourceNamespace: stringField(snapshot, 'sourceNamespace') || null,
      sourceEmojiTokens: context.sourceEmojiTokens,
      sourceEmojiSignature: context.sourceEmojiSignature,
    };
  }

  private insertIntegrity(insert: RagExperienceInsert) {
    return validateRagExperienceIntegrity(
      { ...insert, versions: insert },
      {
        mode: 'COMPATIBILITY_REQUIRED',
        expectedVersions: currentRagCompatibility({
          embeddingModel: this.appConfig.ai.embeddingModel(),
          embeddingDimensions: this.appConfig.ai.embeddingDimensions(),
        }),
      },
    );
  }

  private logCaptured(
    run: MessageUnderstandingRun,
    insert: RagExperienceInsert,
    result: { id: string; created: boolean },
    integrity: ReturnType<typeof validateRagExperienceIntegrity>,
  ): void {
    // Per message (and per row of a corpus bootstrap), so debug: insights
    // and the stored row carry the same facts.
    this.logger.debug(
      JSON.stringify({
        event: 'rag_experience_captured',
        experienceId: result.id,
        created: result.created,
        understandingRunId: run.id,
        claimCount: insert.resolvedClaims.length,
        processingPath: run.processingPath,
        // An existing row was not written from this payload, so its integrity
        // is not reported from it.
        integrity: result.created
          ? {
              valid: integrity.validForRetrieval,
              fatalReasons: integrity.fatalReasons,
              warnings: integrity.warnings,
              diagnosticsTotal: integrity.diagnosticsTotal,
            }
          : null,
      }),
    );
  }

  private async resolveOriginalIdentity(
    rawMessageId: string,
    snapshot: Record<string, unknown>,
  ): Promise<{
    originalSourceId: string | null;
    originalExternalMessageId: string | null;
  }> {
    const fromSnapshot = {
      originalSourceId:
        stringField(snapshot, 'originalSourceId') ||
        stringField(snapshot, 'sourceId') ||
        null,
      originalExternalMessageId:
        stringField(snapshot, 'originalExternalMessageId') ||
        stringField(snapshot, 'externalMessageId') ||
        null,
    };
    const raw = await this.raws.findOne({
      where: { id: rawMessageId },
      relations: { source: true },
    });
    return {
      originalSourceId:
        raw?.source?.externalId || fromSnapshot.originalSourceId,
      originalExternalMessageId:
        raw?.externalMessageId || fromSnapshot.originalExternalMessageId,
    };
  }
}

function contextHashOf(
  canonicalText: string,
  replyContextSnapshot: unknown,
): string {
  return createHash('sha256')
    .update(JSON.stringify({ canonicalText, replyContextSnapshot }))
    .digest('hex');
}
