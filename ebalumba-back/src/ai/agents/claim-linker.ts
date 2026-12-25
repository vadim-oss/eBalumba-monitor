import {
  llmBudgetOf,
  recordLlmAnswer,
  recordLlmUsage,
} from './llm-call-context';
import { LlmCallUsage } from '../invocation/llm-call-usage';
import { Injectable, Logger } from '@nestjs/common';
import { ClaimLocationSource } from '../../common/enums';
import { ProcessingState } from '../../processing/state/processing-state';
import {
  LinkedClaimItemSchema,
  normalizeClaimLinkingResponse,
} from '../schemas/claim-linking.schema';
import { claimLinkingPrompt } from '../prompts/claim-linking.prompt';
import { LlmBatchCoordinator } from '../batch/llm-batch.coordinator';
import { TRACE_STAGES, tracedMessageOf } from '../tracing/understanding-trace';
import { rejectedInvalidSchemaClaim } from '../../processing/claims/rejected-claim';
import { validateUnknownMentions } from '../../processing/unknown-mentions/validate-unknown-mentions';
import type { MessageUnderstandingResult } from '../../processing/unknown-mentions/unknown-mention';
import { reconcileUnderstanding } from '../../processing/claims/message-triage';
import { buildLocationResolution } from '../../processing/location-resolution';
import {
  LocationResolutionStage,
  recordCurrentMentionSelection,
} from '../../processing/claims/location-selection';
import { allowedRegionIds } from './claim-linking.context';
import { buildClaimLinkingInput } from './claim-linking.input';
import {
  prepareLinkedClaim,
  type AcceptedLinkedClaim,
} from './claim-linking.prepare';
import {
  toResolvedLinkedClaim,
  uniqueDirectionTargetMentions,
} from './claim-linking.resolved';

@Injectable()
export class ClaimLinker {
  private readonly logger = new Logger(ClaimLinker.name);

  constructor(private readonly coordinator: LlmBatchCoordinator) {}

  async understand(
    state: ProcessingState,
  ): Promise<MessageUnderstandingResult> {
    const allowedIds = allowedRegionIds(state);
    const input = buildClaimLinkingInput(state, [...allowedIds]);
    const usage = new LlmCallUsage();
    const result = await this.coordinator
      .invoke({
        prompt: claimLinkingPrompt,
        input,
        normalizedText: state.normalization.text,
        sourceId: state.message.raw.sourceId,
        budget: llmBudgetOf(state),
        trace: {
          stage: TRACE_STAGES.claimLinking,
          messages: [tracedMessageOf(state)],
        },
        usage,
      })
      .finally(() => recordLlmUsage(state, usage));
    recordLlmAnswer(state, result);
    // The invocation layer validated `result.data` against the prompt's
    // response schema (with or without evidence); each claim is checked
    // below against the stricter item contract.
    const response = normalizeClaimLinkingResponse(result.data);
    const accepted: AcceptedLinkedClaim[] = [];
    response.claims.forEach((item, index) => {
      const contract = LinkedClaimItemSchema.safeParse(item);
      if (!contract.success) {
        state.claims.rejected.push(rejectedInvalidSchemaClaim(index, item));
        return;
      }
      const prepared = prepareLinkedClaim(
        contract.data,
        index,
        state,
        allowedIds,
        this.logger,
      );
      if ('rejected' in prepared) {
        state.claims.rejected.push(prepared.rejected);
        return;
      }
      accepted.push(prepared.accepted);
    });
    const directionTargetMentions = uniqueDirectionTargetMentions(
      accepted
        .filter((entry) => entry.locationSource !== ClaimLocationSource.REPLY)
        .map((entry) => entry.mention),
    );
    const claims = accepted.map((entry) =>
      toResolvedLinkedClaim(entry, state, directionTargetMentions),
    );
    promoteResolvedAmbiguousHits(state, accepted);
    const mentions = validateUnknownMentions(response.unknownMentions, state);
    const reconciled = reconcileUnderstanding({
      decision: response.decision,
      messageClass: response.messageClass,
      claims,
      decisionConfidence: response.decisionConfidence,
    });
    return {
      ...reconciled,
      unknownMentions: mentions.accepted,
      evidence: response.evidence,
    };
  }
}

function promoteResolvedAmbiguousHits(
  state: ProcessingState,
  accepted: AcceptedLinkedClaim[],
): void {
  // Only current-message claims select current locations: a REPLY claim's
  // region belongs to an ancestor and never resolves a current mention.
  const current = accepted.filter(
    (entry) => entry.locationSource === ClaimLocationSource.CURRENT,
  );
  for (const entry of current) {
    if (entry.mention && entry.hit) {
      // Claim linking runs after Local RAG (threat.graph), so live Local RAG
      // never saw this selection.
      recordCurrentMentionSelection(state, {
        start: entry.mention.start,
        end: entry.mention.end,
        regionId: entry.hit.region.id,
        stage: LocationResolutionStage.POST_LOCAL_RAG,
      });
    }
  }
  const usedIds = new Set(
    current
      .map((entry) => entry.hit?.region.id)
      .filter((id): id is string => Boolean(id)),
  );
  if (usedIds.size === 0) {
    return;
  }
  const promoted = state.location.ambiguousHits.filter((hit) =>
    usedIds.has(hit.region.id),
  );
  if (promoted.length === 0) {
    return;
  }
  state.location.hits = [...state.location.hits, ...promoted];
  state.location.ambiguousHits = state.location.ambiguousHits.filter(
    (hit) => !usedIds.has(hit.region.id),
  );
  state.location.aliasHits = state.location.hits.flatMap((item) =>
    item.alias ? [item.alias] : [],
  );
  state.location.ambiguousAliasHits = state.location.ambiguousHits.flatMap(
    (item) => (item.alias ? [item.alias] : []),
  );
  state.location.resolution = buildLocationResolution({
    selected: state.location.hits,
    ambiguous: state.location.ambiguousHits,
    usedDefaultRegion: state.location.usedDefaultRegion,
    agentSelected: false,
    claimLinkingSelected: true,
    defaultRegionId: state.message.defaultRegionId,
    thinkingSummary: state.location.resolution?.thinkingSummary ?? null,
    evidence: state.location.resolution?.evidence ?? null,
  });
}
