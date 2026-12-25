import {
  MessageClass,
  MessageDecision,
  ProcessingPath,
  ResolutionMethod,
} from '../common/enums';
import {
  ResolvedClaimSchema,
  type ResolvedClaim,
} from '../ai/schemas/resolved-claim.schema';
import type { RejectedClaimSnapshot } from './claims/rejected-claim';
import type { MessageUnderstandingRun } from './entities/message-understanding-run.entity';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { ProcessingState } from './state/processing-state';
import { parseStructureHints } from './contracts/structure-hints';
import {
  AMBIGUITY_AGENT_CLAIMS_REASON,
  DETERMINISTIC_CLAIMS_REASON,
} from './claims/deterministic-claim-gate';
import {
  asRecord,
  isRecord,
  numberField,
  stringField,
} from '../rag/snapshot-record';
import type { LocationResolutionSnapshot } from './location-resolution';
import type { ReplyChainStopReason } from './state/processing-state';
import { DEFAULT_SOURCE_WEIGHT } from './claims/claim-confidence';

/**
 * Resolution method of a run stored without one (a labeled corpus row),
 * derived from its path, link reason and LLM provider.
 */
function derivedResolutionMethod(
  run: MessageUnderstandingRun,
): ResolutionMethod {
  if (run.processingPath === ProcessingPath.LOCAL_RAG) {
    return ResolutionMethod.LOCAL_RAG;
  }
  const llmUsed = run.llmProvider != null;
  if (run.claimsLinkReason === AMBIGUITY_AGENT_CLAIMS_REASON) {
    return llmUsed ? ResolutionMethod.AGENT : ResolutionMethod.DETERMINISTIC;
  }
  if (llmUsed) {
    return ResolutionMethod.LLM;
  }
  return run.deterministicFinalizationReason === DETERMINISTIC_CLAIMS_REASON
    ? ResolutionMethod.DETERMINISTIC
    : ResolutionMethod.RULE;
}

/**
 * A stored run cannot be restored: one of its resolved claims does not
 * satisfy `ResolvedClaimSchema`. The retry path records it as a failed run
 * so the message is understood again instead of being published empty.
 */
export class InvalidStoredRunError extends Error {
  constructor(
    readonly runId: string,
    readonly claimIndex: number,
    readonly issues: string,
  ) {
    super(
      `Understanding run ${runId} holds an invalid resolved claim at index ${claimIndex}: ${issues}`,
    );
    this.name = 'InvalidStoredRunError';
  }
}

/**
 * Rebuilds the state a downstream retry publishes from a stored run. Every
 * value the publisher reads (source weight, location resolution, reply
 * chain flags, claims, decision) comes from the run or the message's source,
 * so a retry persists the same Signals the first run would have.
 */
export function restoreProcessingStateFromRun(
  rawMessage: RawMessage,
  run: MessageUnderstandingRun,
): ProcessingState {
  const state = new ProcessingState(rawMessage);
  state.message.runId = run.id;
  state.claims.resolved = asResolvedClaims(run.id, run.resolvedClaims);
  state.claims.rejected = asRejectedClaims(run.rejectedClaims);
  state.claims.needLlm = run.claimsNeedLlm;
  state.claims.linkReason = run.claimsLinkReason;
  state.llm.skipReason = run.llmSkipReason ?? null;
  state.decision.messageDecision =
    run.messageDecision ?? MessageDecision.UNRESOLVED;
  state.decision.messageClass = run.messageClass ?? MessageClass.UNCERTAIN;
  state.decision.confidence = run.decisionConfidence ?? 0;
  state.extraction.unknownMentions = Array.isArray(run.unknownMentions)
    ? (run.unknownMentions as ProcessingState['extraction']['unknownMentions'])
    : [];
  state.llm.used = run.llmProvider != null;
  state.llm.provider = run.llmProvider ?? null;
  state.llm.model = run.llmModel ?? null;
  state.decision.resolutionMethod =
    run.resolutionMethod ?? derivedResolutionMethod(run);
  const snapshot = asRecord(run.currentMessageSnapshot);
  state.normalization.text = stringField(snapshot, 'normalizedText');
  state.normalization.textHash = stringField(snapshot, 'textHash');
  restoreSource(state, rawMessage, snapshot);
  state.message.sourceIsOfficial =
    run.sourceIsOfficial === true ||
    snapshot.sourceIsOfficial === true ||
    rawMessage.source?.isOfficial === true;
  state.location.resolution = storedLocationResolution(
    asRecord(run.extractionSnapshot).locationResolution,
  );
  restoreReplyFlags(state, asRecord(run.replyContextSnapshot));
  state.contract.kind = run.inputContractKind;
  state.contract.id = run.inputContractId;
  state.contract.version = run.inputContractVersion;
  state.contract.matchedDefinitionId = run.matchedContractDefinitionId;
  state.contract.matched = run.contractMatched === true;
  state.contract.validated = run.contractValidated === true;
  state.decision.deterministicFinalizationEligible =
    run.deterministicFinalizationEligible === true;
  state.decision.deterministicFinalizationReason =
    run.deterministicFinalizationReason || 'not_evaluated';
  state.contract.parserKey = run.parserKey;
  state.contract.parserVersion = run.parserVersion;
  state.contract.unconsumedTextLength = run.unconsumedTextLength ?? 0;
  state.contract.parserDiagnostics = Array.isArray(run.parserDiagnostics)
    ? (run.parserDiagnostics as string[])
    : [];
  state.contract.structureHints = parseStructureHints(run.structureHints);
  return state;
}

/**
 * Source fields as the first run saw them: the run snapshot first (it holds
 * the weight used then), the message's loaded source otherwise.
 */
function restoreSource(
  state: ProcessingState,
  rawMessage: RawMessage,
  snapshot: Record<string, unknown>,
): void {
  const source = rawMessage.source ?? null;
  state.message.source = source;
  state.message.sourceType = source?.type ?? null;
  state.message.sourceWeight =
    numberField(snapshot, 'sourceWeight') ??
    source?.trustWeight ??
    DEFAULT_SOURCE_WEIGHT;
  const defaultRegionId = snapshot.defaultRegionId;
  state.message.defaultRegionId =
    typeof defaultRegionId === 'string'
      ? defaultRegionId
      : (source?.defaultRegionId ?? null);
}

/** The location resolution stored in the extraction snapshot; null when absent or malformed. */
function storedLocationResolution(
  value: unknown,
): LocationResolutionSnapshot | null {
  if (
    !isRecord(value) ||
    typeof value.method !== 'string' ||
    !Array.isArray(value.selected) ||
    !Array.isArray(value.ambiguousCandidates)
  ) {
    return null;
  }
  return value as unknown as LocationResolutionSnapshot;
}

/** Reply chain flags that decide whether REROUTE claims may be persisted. */
function restoreReplyFlags(
  state: ProcessingState,
  replySnapshot: Record<string, unknown>,
): void {
  state.reply.truncated = replySnapshot.truncated === true;
  state.reply.missingAncestor = replySnapshot.missingAncestor === true;
  const stopReason = replySnapshot.stopReason;
  state.reply.stopReason =
    typeof stopReason === 'string'
      ? (stopReason as ReplyChainStopReason)
      : null;
}

function asResolvedClaims(runId: string, value: unknown): ResolvedClaim[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((item, index) => {
    const result = ResolvedClaimSchema.safeParse(item);
    if (!result.success) {
      throw new InvalidStoredRunError(runId, index, result.error.message);
    }
    return result.data;
  });
}

function asRejectedClaims(value: unknown): RejectedClaimSnapshot[] {
  return Array.isArray(value) ? (value as RejectedClaimSnapshot[]) : [];
}
