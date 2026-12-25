import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull, Repository } from 'typeorm';
import {
  ProcessingPath,
  ResolutionMethod,
  UnderstandingDownstreamStage,
  UnderstandingRunStatus,
} from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { serializeError } from '../common/logging/error-serialize';
import { CLAIM_LINKING_SCHEMA_VERSION } from '../ai/schemas/claim-linking.schema';
import { shouldPersistClaim } from './claims/should-persist-claim';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { MessageUnderstandingRun } from './entities/message-understanding-run.entity';
import { PROCESSING_PIPELINE_VERSION } from './pipeline-version';
import { LocationResolutionStage } from './claims/location-selection';
import { ProcessingState } from './state/processing-state';
import { mentionRegionGeo } from './claims/mention-region-geo';
import { LocalRagContractViolation } from './local-rag-contract-violation';
import {
  directReplyRawMessageId,
  replyContextChainSnapshot,
} from './reply-context-chain';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import {
  acquireAdvisoryXactLock,
  understandingRunLockKey,
} from './advisory-lock';

@Injectable()
export class MessageUnderstandingService {
  constructor(
    @InjectRepository(MessageUnderstandingRun)
    private readonly runs: Repository<MessageUnderstandingRun>,
    private readonly appConfig: AppConfig,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async recordFromState(
    state: ProcessingState,
    input: {
      status: UnderstandingRunStatus;
      durationMs: number;
      error?: unknown;
    },
  ): Promise<MessageUnderstandingRun> {
    const run = await this.withLockedTransaction(
      state.message.raw.id,
      (manager) => this.saveCurrentRun(manager, state, input),
    );
    state.message.runId = run.id;
    return run;
  }

  async recordFailure(
    rawMessage: RawMessage,
    error: unknown,
    durationMs: number,
    state?: ProcessingState,
  ): Promise<void> {
    const recording = state ?? new ProcessingState(rawMessage);
    if (error instanceof LocalRagContractViolation) {
      recording.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
      recording.rag.reasons = uniqueReasons([
        ...recording.rag.reasons,
        ...error.reasons,
        'BUSINESS_VALIDATION',
        'LOCAL_RAG_CONTRACT_VIOLATION',
      ]);
    }
    await this.recordFromState(recording, {
      status: UnderstandingRunStatus.FAILED,
      durationMs,
      error,
    });
  }

  async recordDownstreamFailure(
    runId: string,
    stage: UnderstandingDownstreamStage,
    error: unknown,
  ): Promise<void> {
    const run = await this.runs.findOne({ where: { id: runId } });
    if (!run) {
      return;
    }
    run.downstreamStage = stage;
    run.downstreamError = serializeError(error);
    await this.runs.save(run);
  }

  async clearDownstreamFailure(runId: string): Promise<void> {
    const run = await this.runs.findOne({ where: { id: runId } });
    if (!run) {
      return;
    }
    run.downstreamStage = null;
    run.downstreamError = null;
    await this.runs.save(run);
  }

  /** The current run of a message; inside a transaction, through its `manager`. */
  findCurrentRun(
    rawMessageId: string,
    manager?: EntityManager,
  ): Promise<MessageUnderstandingRun | null> {
    const repo = manager
      ? manager.getRepository(MessageUnderstandingRun)
      : this.runs;
    return repo.findOne({
      where: { rawMessageId, supersededAt: IsNull() },
      order: { createdAt: 'DESC' },
    });
  }

  private async withLockedTransaction<T>(
    rawMessageId: string,
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await acquireAdvisoryXactLock(
        manager,
        understandingRunLockKey(rawMessageId),
      );
      return work(manager);
    });
  }

  private async saveCurrentRun(
    manager: EntityManager,
    state: ProcessingState,
    input: {
      status: UnderstandingRunStatus;
      durationMs: number;
      error?: unknown;
    },
  ): Promise<MessageUnderstandingRun> {
    const runs = manager.getRepository(MessageUnderstandingRun);
    const previous = await this.findCurrentRun(state.message.raw.id, manager);
    const resolved = state.claims.resolved;
    const persisted = resolved.filter((claim) => shouldPersistClaim(claim));
    const runId = randomUUID();
    if (previous) {
      previous.supersededAt = new Date();
      previous.supersededByRunId = runId;
      await runs.save(previous);
    }
    const run = await runs.save(
      runs.create({
        id: runId,
        rawMessageId: state.message.raw.id,
        replyRawMessageId: directReplyRawMessageId(state.reply.chain),
        status: input.status,
        processingPath: processingPathOf(state),
        pipelineVersion: PROCESSING_PIPELINE_VERSION,
        schemaVersion: CLAIM_LINKING_SCHEMA_VERSION,
        // The provider that answered (the fallback may answer instead).
        llmProvider: state.llm.used
          ? (state.llm.provider ?? this.appConfig.ai.provider())
          : null,
        llmModel: state.llm.used
          ? (state.llm.model ?? this.appConfig.ai.model())
          : null,
        currentMessageSnapshot: currentMessageSnapshot(state),
        replyContextSnapshot: replyContextChainSnapshot(state.reply.chain, {
          truncated: state.reply.truncated,
          stopReason: state.reply.stopReason,
          missingAncestor: state.reply.missingAncestor,
        }),
        extractionSnapshot: extractionSnapshot(state),
        resultSnapshot: resultSnapshot(persisted),
        resolvedClaims: resolved,
        rejectedClaims: state.claims.rejected,
        ambiguousClaims: ambiguousSnapshot(state),
        claimsNeedLlm: state.claims.needLlm,
        claimsLinkReason: state.claims.linkReason,
        llmSkipReason: state.llm.skipReason,
        ...ragRunFields(state),
        messageDecision: state.decision.messageDecision,
        messageClass: state.decision.messageClass,
        decisionConfidence: state.decision.confidence,
        unknownMentions: state.extraction.unknownMentions,
        understandingEvidence: state.decision.evidence || null,
        sourceIsOfficial: state.message.sourceIsOfficial,
        ...contractRunFields(state),
        durationMs: input.durationMs,
        ...pipelineMetricFields(state),
        error: input.error ? serializeError(input.error) : null,
        downstreamStage: null,
        downstreamError: null,
        previousRunId: previous?.id ?? null,
        supersededByRunId: null,
        supersededAt: null,
      }),
    );
    return run;
  }
}

function ragRunFields(
  state: ProcessingState,
): Partial<MessageUnderstandingRun> {
  return {
    ragGateDecision: state.rag.decision,
    ragGateReasons: state.rag.decision == null ? null : state.rag.reasons,
    ragCorpusRevision: state.rag.corpusRevision,
    ragEvaluatorVersion: state.rag.evaluatorVersion,
    ragGateConfigHash: state.rag.gateConfigHash,
    ragNeighbors: state.rag.decision == null ? null : state.rag.neighbors,
    ragDurationMs: state.rag.durationMs,
  };
}

function pipelineMetricFields(
  state: ProcessingState,
): Partial<MessageUnderstandingRun> {
  const nodeDurationsMs: Record<string, number> = {};
  for (const { node, ms } of state.timing.nodeDurations) {
    nodeDurationsMs[node] = (nodeDurationsMs[node] ?? 0) + ms;
  }
  return {
    resolutionMethod: state.decision.resolutionMethod,
    nodeDurationsMs,
    llmCalls: state.llm.calls,
    llmCacheHits: state.llm.cacheHits,
    llmFallbackUses: state.llm.fallbackUses,
    llmBudgetWaits: state.llm.budgetWaits,
    llmBudgetWaitMs: Math.round(state.llm.budgetWaitMs),
    llmBatchSize: state.llm.batchSize,
  };
}

function contractRunFields(
  state: ProcessingState,
): Partial<MessageUnderstandingRun> {
  return {
    inputContractKind: state.contract.kind,
    inputContractId: state.contract.id,
    inputContractVersion: state.contract.version,
    matchedContractDefinitionId: state.contract.matchedDefinitionId,
    contractMatched: state.contract.matched,
    contractValidated: state.contract.validated,
    deterministicFinalizationEligible:
      state.decision.deterministicFinalizationEligible,
    deterministicFinalizationReason:
      state.decision.deterministicFinalizationReason,
    parserDiagnostics: state.contract.parserDiagnostics,
    unconsumedTextLength: state.contract.unconsumedTextLength,
    parserKey: state.contract.parserKey,
    parserVersion: state.contract.parserVersion,
    structureHints: state.contract.structureHints,
    contractParseResult: state.contract.parseResult,
  };
}

function processingPathOf(state: ProcessingState): ProcessingPath {
  if (state.decision.resolutionMethod === ResolutionMethod.LOCAL_RAG) {
    return ProcessingPath.LOCAL_RAG;
  }
  if (!state.llm.used) {
    return ProcessingPath.DETERMINISTIC;
  }
  const hasDeterministicFeatures =
    state.extraction.threatMentions.length > 0 ||
    state.extraction.locationMentions.length > 0;
  return hasDeterministicFeatures ? ProcessingPath.HYBRID : ProcessingPath.LLM;
}

export function currentMessageSnapshot(state: ProcessingState): unknown {
  return {
    id: state.message.raw.id,
    text: state.message.raw.text,
    externalMessageId: state.message.raw.externalMessageId,
    sourceId: state.message.raw.sourceId,
    publishedAt: state.message.raw.publishedAt,
    textHash: state.normalization.textHash || state.message.raw.textHash,
    normalizedText: state.normalization.text,
    semanticText: state.normalization.semanticText,
    symbolMentions: state.normalization.symbolMentions,
    sourceNamespace: state.normalization.sourceNamespace,
    sourceEmojiTokens: state.normalization.sourceEmojiTokens,
    sourceWeight: state.message.sourceWeight,
    defaultRegionId: state.message.defaultRegionId,
    sourceIsOfficial: state.message.sourceIsOfficial,
  };
}

export function extractionSnapshot(state: ProcessingState): unknown {
  return {
    extraction: state.extraction.deterministic,
    threatMentions: state.extraction.threatMentions.map((mention) => ({
      text: mention.text,
      kind: mention.kind,
      action: mention.action,
      threatType: mention.threatType,
      mentionedModels: mention.mentionedModels,
    })),
    locationMentions: state.extraction.locationMentions.map((mention) => ({
      text: mention.text,
      start: mention.start,
      end: mention.end,
      role: mention.role ?? null,
      regionId: mention.resolvedHit?.region.id ?? null,
      regionType: mention.resolvedHit?.region.type ?? null,
      regionIds: mention.candidates.map((hit) => hit.region.id),
      // Proven administrative chains of the resolved region and candidates;
      // Local RAG placeholders read the chosen region's entry.
      regionGeo: mentionRegionGeo([mention.resolvedHit, ...mention.candidates]),
      // When the final region became available relative to Local RAG; shadow
      // evaluation reads POST_LOCAL_RAG selections as live saw them.
      resolutionStage: mention.resolvedHit
        ? (mention.resolutionStage ?? LocationResolutionStage.PRE_LOCAL_RAG)
        : null,
    })),
    ambiguousLocationIds: state.location.ambiguousHits.map(
      (hit) => hit.region.id,
    ),
    infoWindow: state.extraction.infoWindow,
    // Location resolution the Signals carry; a downstream retry restores it.
    locationResolution: state.location.resolution,
    deterministicClaimHints: state.claims.hints,
    // Why the deterministic claim gate left free text to RAG / LLM (null when
    // it finalized the message or a trusted contract decided first).
    deterministicClaimRejection: state.claims.gateRejection,
  };
}

function ambiguousSnapshot(state: ProcessingState): unknown {
  if (state.location.ambiguousHits.length === 0) {
    return null;
  }
  return state.location.ambiguousHits.map((hit) => ({
    phrase: hit.normalizedPhrase,
    regionId: hit.region.id,
    regionName: hit.region.name,
    regionType: hit.region.type,
  }));
}

function resultSnapshot(claims: ResolvedClaim[]): unknown {
  return claims.map((claim) => ({
    locationSource: claim.locationSource,
    contextRelation: claim.contextRelation,
    role: claim.locationMention.role,
    action: claim.action,
    kind: claim.kind,
    threatType: claim.threatType,
    movementDirection: claim.movementDirection,
    stateId: claim.location.stateId,
    communityId: claim.location.communityId,
    settlementId: claim.location.settlementId,
    locationConfidence: claim.locationConfidence,
    threatConfidence: claim.threatConfidence,
    relationConfidence: claim.relationConfidence,
    totalConfidence: claim.totalConfidence,
    evidenceText: claim.evidenceText,
  }));
}

function uniqueReasons(values: string[]): string[] {
  return [...new Set(values)];
}
