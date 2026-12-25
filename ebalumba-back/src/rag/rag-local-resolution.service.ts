import { Inject, Injectable, Logger } from '@nestjs/common';
import { EMBEDDING_PROVIDER } from '../common/tokens';
import { AppConfig } from '../common/config/app-config.service';
import {
  MessageClass,
  MessageDecision,
  RagShadowGateDecision,
} from '../common/enums';
import type { EmbeddingProvider } from '../ai/interfaces/embedding.provider';
import {
  retrievalUnavailableReason,
  unavailableResolutionResult,
} from './retrieval-failure';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import type { ProcessingState } from '../processing/state/processing-state';
import { RagExperienceQueryRepository } from './rag-experience.query.repository';
import { RagCorpusRevisionService } from './rag-corpus-revision.service';
import { ragGateConfigFromApp, ragGateConfigHash } from './rag-gate-config';
import {
  RagTextCanonicalizer,
  locationSpansFromExtractionSnapshot,
  locationSpansFromReplyItem,
} from './rag-text-canonicalizer';
import {
  allowlistFromSnapshots,
  defaultRegionIdFromSnapshots,
  locationMentionCount,
  preLocalRagExtractionSnapshot,
  unresolvedMentionCount,
} from './rag-shadow-context';
import {
  currentRagCompatibility,
  RAG_EVALUATOR_VERSION,
  type RagRetrievalMode,
} from './rag.constants';
import { parseCanonicalContextEnvelope } from './context-envelope';
import type { NeighbourIntegrityDiagnostics } from './neighbour-integrity-filter';
import { serializeError } from '../common/logging/error-serialize';
import type { LocationPlaceholderMapping } from './claim-skeleton';
import type { VerifiedExperienceHit } from './verified-experience-hit';
import {
  asRecord,
  hintsFromSnapshot,
  mentionedModelsFromSnapshot,
  numberField,
  rawMessageIdOf,
  repliesFromSnapshot,
  stringField,
  unique,
} from './rag-snapshot-fields';
import {
  evaluateLocalResolution,
  type LocalRagNeighbor,
  type LocalResolutionQuery,
} from './local-resolution-core';
import { DEFAULT_SOURCE_WEIGHT } from '../processing/claims/claim-confidence';

export { validateGateClaims } from './local-resolution-claim-validation';
export type {
  LocalRagNeighbor,
  LocalResolutionQuery,
} from './local-resolution-core';

export interface LocalResolutionResult {
  decision: RagShadowGateDecision;
  claims: ResolvedClaim[];
  reasons: string[];
  neighbors: LocalRagNeighbor[];
  skeletonConsensus: unknown;
  conflictingSkeletonMargin: number | null;
  /** `null` when the database failed before the revision was read. */
  corpusRevision: number | null;
  evaluatorVersion: string;
  gateConfigHash: string;
  durationMs: number;
  contextRepresentation: string;
  messageClass: MessageClass | null;
  messageDecision: MessageDecision | null;
  /** Neighbours removed by the integrity filter; empty when unavailable. */
  integrity: NeighbourIntegrityDiagnostics;
  /** Retrieval mode that produced `neighbors`. */
  retrievalMode: RagRetrievalMode;
}

@Injectable()
export class RagLocalResolutionService {
  private readonly logger = new Logger(RagLocalResolutionService.name);

  constructor(
    private readonly experiences: RagExperienceQueryRepository,
    private readonly canonicalizer: RagTextCanonicalizer,
    private readonly corpus: RagCorpusRevisionService,
    @Inject(EMBEDDING_PROVIDER)
    private readonly embeddings: EmbeddingProvider,
    private readonly appConfig: AppConfig,
  ) {}

  queryFromState(state: ProcessingState): LocalResolutionQuery {
    const context = this.canonicalizer.canonicalizeContext({
      currentText: state.normalization.text || state.message.raw.text,
      currentMentions: locationSpansFromExtractionSnapshot({
        locationMentions: state.extraction.locationMentions,
      }),
      currentRawMessageId: state.message.raw.id,
      replies: state.reply.chain.map((item) => ({
        text: item.text,
        mentions: locationSpansFromReplyItem(item, item.text),
        rawMessageId: item.rawMessageId,
        depth: item.depth,
      })),
      claims: state.claims.hints,
      sourceNamespace: state.normalization.sourceNamespace,
    });
    const currentRegionIds = new Set(
      state.extraction.locationMentions.flatMap((mention) =>
        mention.candidates.map((candidate) => candidate.region.id),
      ),
    );
    return {
      contextRepresentation: context.contextRepresentation,
      locationPlaceholders: context.locationPlaceholders,
      allowlist: {
        currentRegionIds,
        replyItems: state.reply.chain.map((item) => ({
          rawMessageId: item.rawMessageId,
          depth: item.depth,
          regionIds: new Set(
            (item.locationMentions ?? []).flatMap((mention) =>
              mention.candidates.map((candidate) => candidate.region.id),
            ),
          ),
        })),
        defaultRegionId: state.message.defaultRegionId,
      },
      unresolvedMentionCount: state.extraction.locationMentions.filter(
        (item) => item.resolvedHit == null,
      ).length,
      locationMentionCount: state.extraction.locationMentions.length,
      currentMessageText: state.message.raw.text,
      currentRawMessageId: state.message.raw.id,
      deterministicHints: state.claims.hints,
      mentionedModels: mentionedModelsFromState(state),
      sourceWeight: state.message.sourceWeight,
      sourceNamespace: state.normalization.sourceNamespace,
      sourceEmojiTokens: context.sourceEmojiTokens,
      sourceEmojiSignature: context.sourceEmojiSignature,
      sourceEmojiScopeRequired: context.emojiPresent,
    };
  }

  queryFromSnapshots(input: {
    currentMessageSnapshot: unknown;
    extractionSnapshot: unknown;
    replyContextSnapshot: unknown;
    locationPlaceholders?: LocationPlaceholderMapping;
    contextRepresentation?: string;
    excludeExperienceId?: string;
    excludeMessageUnderstandingRunId?: string;
  }): LocalResolutionQuery {
    // The query mirrors live Local RAG: selections made after it (claim
    // linking, ambiguity agent) are seen as the ambiguity live saw.
    const extractionSnapshot = preLocalRagExtractionSnapshot(
      input.extractionSnapshot,
    );
    const current = asRecord(input.currentMessageSnapshot);
    const currentText =
      stringField(current, 'normalizedText') ||
      stringField(current, 'text') ||
      input.contextRepresentation ||
      '';
    const context = this.canonicalizer.canonicalizeContext({
      currentText,
      currentMentions: locationSpansFromExtractionSnapshot(extractionSnapshot),
      currentRawMessageId: rawMessageIdOf(current),
      replies: repliesFromSnapshot(input.replyContextSnapshot),
      sourceNamespace: stringField(current, 'sourceNamespace') || null,
    });
    const placeholders =
      Object.keys(context.locationPlaceholders).length > 0
        ? context.locationPlaceholders
        : (input.locationPlaceholders ?? {});
    const defaultRegionId = defaultRegionIdFromSnapshots({
      currentMessageSnapshot: input.currentMessageSnapshot,
      extractionSnapshot: extractionSnapshot,
    });
    const extraction = asRecord(extractionSnapshot);
    return {
      contextRepresentation:
        context.contextRepresentation ||
        input.contextRepresentation ||
        currentText,
      locationPlaceholders: placeholders,
      allowlist: allowlistFromSnapshots({
        locationPlaceholders: placeholders,
        extractionSnapshot: extractionSnapshot,
        replyContextSnapshot: input.replyContextSnapshot,
        defaultRegionId,
      }),
      unresolvedMentionCount: unresolvedMentionCount(extractionSnapshot),
      locationMentionCount: locationMentionCount(extractionSnapshot),
      currentMessageText: stringField(current, 'text') || currentText,
      currentRawMessageId: rawMessageIdOf(current),
      deterministicHints: hintsFromSnapshot(extraction),
      mentionedModels: mentionedModelsFromSnapshot(extraction),
      sourceWeight:
        numberField(current, 'sourceWeight') ?? DEFAULT_SOURCE_WEIGHT,
      sourceNamespace:
        stringField(current, 'sourceNamespace') ||
        stringField(extraction, 'sourceNamespace') ||
        null,
      sourceEmojiTokens: context.sourceEmojiTokens,
      sourceEmojiSignature: context.sourceEmojiSignature,
      sourceEmojiScopeRequired: context.emojiPresent,
      excludeExperienceId: input.excludeExperienceId,
      excludeMessageUnderstandingRunId: input.excludeMessageUnderstandingRunId,
    };
  }

  async resolveFromState(
    state: ProcessingState,
  ): Promise<LocalResolutionResult> {
    return this.resolve(this.queryFromState(state));
  }

  async resolve(query: LocalResolutionQuery): Promise<LocalResolutionResult> {
    return (await this.resolveWithRetrieval(query)).result;
  }

  /**
   * `resolve` plus the retrieved candidate window, best first and before the
   * integrity filter (empty when retrieval failed). The golden evaluation
   * reports both sides of the filter from it. The retrieval mode defaults to
   * `RAG_RETRIEVAL_MODE`.
   */
  async resolveWithRetrieval(
    query: LocalResolutionQuery,
    retrieval: RagRetrievalMode = this.appConfig.rag.retrievalMode(),
  ): Promise<{
    result: LocalResolutionResult;
    retrieved: VerifiedExperienceHit[];
  }> {
    const startedAt = Date.now();
    const gateConfig = ragGateConfigFromApp(this.appConfig);
    const gateConfigHash = ragGateConfigHash(gateConfig);
    let corpusRevision: number | null = null;
    let hits: VerifiedExperienceHit[] = [];
    try {
      corpusRevision = await this.corpus.currentRevision();
      hits = await this.retrieve(query, gateConfig.candidateLimit, retrieval);
      const decided = evaluateLocalResolution({
        query,
        hits,
        gate: gateConfig,
        expectedVersions: currentRagCompatibility({
          embeddingModel: this.appConfig.ai.embeddingModel(),
          embeddingDimensions: this.appConfig.ai.embeddingDimensions(),
        }),
      });
      if (decided.integrity.filtered > 0 || decided.integrity.windowExhausted) {
        // Counts and reason codes only; no ids, text, claims or regions.
        this.logger.log(
          JSON.stringify({
            event: 'rag_local_resolution_integrity',
            retrieved: hits.length,
            candidateLimit: gateConfig.candidateLimit,
            ...decided.integrity,
          }),
        );
      }
      const result: LocalResolutionResult = {
        ...decided,
        corpusRevision,
        evaluatorVersion: RAG_EVALUATOR_VERSION,
        gateConfigHash,
        durationMs: Date.now() - startedAt,
        contextRepresentation: query.contextRepresentation,
        retrievalMode: retrieval,
      };
      return { result, retrieved: hits };
    } catch (error) {
      const reason = retrievalUnavailableReason(error);
      if (!reason) {
        // A defect, not an unavailable dependency: the caller sees it.
        this.logger.error(
          JSON.stringify({
            event: 'rag_local_resolution_failed',
            error: serializeError(error),
          }),
        );
        throw error;
      }
      this.logger.warn(
        JSON.stringify({
          event: 'rag_local_resolution_unavailable',
          reason,
          error: serializeError(error),
        }),
      );
      return {
        result: unavailableResolutionResult({
          reason,
          corpusRevision,
          gateConfigHash,
          durationMs: Date.now() - startedAt,
          contextRepresentation: query.contextRepresentation,
          retrievalMode: retrieval,
        }),
        retrieved: [],
      };
    }
  }

  /**
   * Embeds the query and retrieves the candidate window of VERIFIED hits.
   * Every retrieval mode is a branch here and must keep the verified-row
   * scope of `searchVerifiedExperience`. Hybrid matches the current segment
   * of the embedded context representation (the canonical placeholder text
   * stored as `canonical_text`) lexically; its hits are ordered by rank
   * fusion but keep their cosine `score`, so the gate thresholds are cosine
   * thresholds in every mode.
   */
  private async retrieve(
    query: LocalResolutionQuery,
    candidateLimit: number,
    retrieval: RagRetrievalMode,
  ): Promise<VerifiedExperienceHit[]> {
    const vector = await this.embeddings.embedQuery(
      query.contextRepresentation,
    );
    const scopeRequired = query.sourceEmojiScopeRequired === true;
    if (scopeRequired && !query.sourceNamespace) {
      return [];
    }
    const search = {
      embedding: vector,
      // The candidate window; the core keeps the first topK valid.
      topK: candidateLimit,
      excludeExperienceId: query.excludeExperienceId,
      excludeMessageUnderstandingRunId: query.excludeMessageUnderstandingRunId,
      sourceEmojiScopeRequired: scopeRequired,
      sourceNamespace: query.sourceNamespace ?? null,
      sourceEmojiSignature: query.sourceEmojiSignature ?? '',
    };
    switch (retrieval) {
      case 'vector':
        return this.experiences.searchVerifiedExperience(search);
      case 'hybrid':
        return this.experiences.searchHybrid({
          ...search,
          queryText: lexicalQueryText(query.contextRepresentation),
        });
    }
  }
}

/**
 * The canonical text of the current message inside a context representation
 * (the envelope's `current`), or the representation itself when it is not an
 * envelope (a plain canonical text).
 */
export function lexicalQueryText(contextRepresentation: string): string {
  try {
    return parseCanonicalContextEnvelope(contextRepresentation).current;
  } catch {
    return contextRepresentation;
  }
}

function mentionedModelsFromState(state: ProcessingState): string[] {
  return unique(
    state.extraction.threatMentions.flatMap(
      (mention) => mention.mentionedModels ?? [],
    ),
  );
}
