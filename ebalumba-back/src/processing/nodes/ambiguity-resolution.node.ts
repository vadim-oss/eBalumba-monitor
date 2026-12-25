import { Injectable, Logger } from '@nestjs/common';
import { ProcessingState } from '../state/processing-state';
import { AmbiguityResolverAgent } from '../../ai/agents/ambiguity-resolver.agent';
import { AppConfig } from '../../common/config/app-config.service';
import {
  ClaimLocationSource,
  MessageDecision,
  ResolutionMethod,
} from '../../common/enums';
import { AMBIGUITY_AGENT_CLAIMS_REASON } from '../claims/deterministic-claim-gate';
import { messageClassFromClaims } from '../claims/message-triage';
import { shouldPersistClaim } from '../claims/should-persist-claim';
import { serializeError } from '../../common/logging/error-serialize';
import { buildLocationResolution } from '../location-resolution';
import { ambiguityAgentSkipReason } from '../claims/ambiguity-routing';
import {
  agentSelectedLocationConfidence,
  locationFromHit,
} from '../claims/location-from-hit';
import { IndexedLocationPhrase } from '../../geo/location-alias-index';
import { LlmSkipReason, llmSkipReasonOf } from '../llm-skip-reason';
import { isTooOldForLlm } from '../llm-freshness';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import {
  LocationResolutionStage,
  recordCurrentMentionSelection,
} from '../claims/location-selection';
import { PipelineNodeBase } from './pipeline-node';

@Injectable()
export class AmbiguityResolutionNode extends PipelineNodeBase {
  readonly name = 'ambiguityAgent';
  private readonly logger = new Logger(AmbiguityResolutionNode.name);

  constructor(
    private readonly agent: AmbiguityResolverAgent,
    private readonly appConfig: AppConfig,
  ) {
    super();
  }

  skipReason(state: ProcessingState): string | null {
    return ambiguityAgentSkipReason(state);
  }

  async execute(state: ProcessingState): Promise<ProcessingState> {
    if (this.skipWhenLlmUnavailable(state)) {
      return state;
    }

    const groups = ambiguousPhraseGroups(state);
    const decisions = await Promise.all(
      groups.map((candidates) => this.resolveGroup(state, candidates)),
    );

    const unresolvedReasons: string[] = [];
    for (const { candidates, decision } of decisions) {
      this.attachEvidence(state, decision.evidence);
      if (decision.status !== 'selected') {
        unresolvedReasons.push(decision.reason);
        this.logger.log(
          JSON.stringify({
            event: 'ambiguity_agent_unresolved',
            reason: decision.reason,
          }),
        );
        continue;
      }
      this.attachThinkingSummary(state, decision.thinkingSummary);
      this.applySelection(
        state,
        decision.regionId,
        candidates,
        decision.thinkingSummary,
        decision.evidence,
      );
      state.llm.used = true;
    }
    recordUnresolvedReasons(state, unresolvedReasons);
    if (state.claims.linkReason === AMBIGUITY_AGENT_CLAIMS_REASON) {
      finishAmbiguityOnlyClaims(state);
    }

    return state;
  }

  /** Records the skip reason and returns true when the LLM may not be called for this message. */
  private skipWhenLlmUnavailable(state: ProcessingState): boolean {
    const unavailable = this.llmUnavailability(state);
    if (!unavailable) {
      return false;
    }
    state.llm.skipReason ??= unavailable.skipReason;
    this.logger.log(
      JSON.stringify({
        event: 'ambiguity_agent_skipped',
        reason: unavailable.logReason,
        candidates: state.location.ambiguousHits.length,
      }),
    );
    return true;
  }

  private llmUnavailability(
    state: ProcessingState,
  ): { skipReason: LlmSkipReason; logReason: string } | null {
    if (!this.appConfig.ai.enabled()) {
      return {
        skipReason: LlmSkipReason.AI_DISABLED,
        logReason: 'ai_disabled',
      };
    }
    if (
      isTooOldForLlm(state.message, this.appConfig.processing.maxMessageAgeMs())
    ) {
      return {
        skipReason: LlmSkipReason.STALE,
        logReason: LlmSkipReason.STALE,
      };
    }
    return null;
  }

  private async resolveGroup(
    state: ProcessingState,
    candidates: IndexedLocationPhrase[],
  ) {
    try {
      const decision = await this.agent.resolve(state, candidates);
      return { candidates, decision };
    } catch (error) {
      const skipReason = llmSkipReasonOf(error);
      state.llm.skipReason ??= skipReason;
      this.logger.warn(
        JSON.stringify({
          event: 'ambiguity_agent_skipped',
          reason: 'exception',
          skipReason,
          error: serializeError(error),
        }),
      );
      return {
        candidates,
        decision: {
          status: 'unresolved' as const,
          reason: 'exception',
          thinkingSummary: null,
          evidence: null,
        },
      };
    }
  }

  private applySelection(
    state: ProcessingState,
    regionId: string,
    candidates: IndexedLocationPhrase[],
    thinkingSummary: string | null,
    evidence: string | null,
  ): void {
    const hit = candidates.find((item) => item.region.id === regionId);
    if (!hit) {
      return;
    }

    state.location.hits = [...state.location.hits, hit];
    state.location.ambiguousHits = state.location.ambiguousHits.filter(
      (item) => item.normalizedPhrase !== hit.normalizedPhrase,
    );
    state.location.aliasHits = state.location.hits.flatMap((item) =>
      item.alias ? [item.alias] : [],
    );
    state.location.ambiguousAliasHits = state.location.ambiguousHits.flatMap(
      (item) => (item.alias ? [item.alias] : []),
    );

    const location = locationFromHit(hit);
    state.claims.resolved = state.claims.resolved.map((claim) => {
      const mentionText = claim.locationMention.text;
      const matchesPhrase = Boolean(
        mentionText &&
        (mentionText === hit.normalizedPhrase ||
          mentionText === hit.alias?.phrase ||
          state.extraction.locationMentions.some(
            (mention) =>
              mention.normalizedPhrase === hit.normalizedPhrase &&
              mention.text === mentionText,
          )),
      );
      if (!matchesPhrase) {
        return claim;
      }
      recordSelectionForClaim(state, claim, hit);
      return {
        ...claim,
        location,
        locationConfidence: agentSelectedLocationConfidence(location),
        reasoningSummary: [claim.reasoningSummary, 'location:AMBIGUITY_AGENT']
          .filter(Boolean)
          .join('; '),
      };
    });

    state.location.resolution = buildLocationResolution({
      selected: state.location.hits,
      ambiguous: state.location.ambiguousHits,
      usedDefaultRegion: false,
      agentSelected: true,
      defaultRegionId: state.message.defaultRegionId,
      thinkingSummary,
      evidence,
    });
  }

  private attachEvidence(
    state: ProcessingState,
    evidence: string | null,
  ): void {
    if (!evidence || !state.location.resolution) {
      return;
    }
    state.location.resolution = {
      ...state.location.resolution,
      evidence,
    };
  }

  private attachThinkingSummary(
    state: ProcessingState,
    thinkingSummary: string | null,
  ): void {
    if (!thinkingSummary || !state.location.resolution) {
      return;
    }
    state.location.resolution = {
      ...state.location.resolution,
      thinkingSummary,
    };
  }
}

/**
 * Records on the location resolution why tied candidates stayed ambiguous
 * (`ambiguity_agent:<reason>`), so the run shows it next to the candidates.
 */
function recordUnresolvedReasons(
  state: ProcessingState,
  reasons: string[],
): void {
  if (reasons.length === 0 || state.location.ambiguousHits.length === 0) {
    return;
  }
  const current = state.location.resolution;
  if (!current) {
    return;
  }
  state.location.resolution = buildLocationResolution({
    selected: state.location.hits,
    ambiguous: state.location.ambiguousHits,
    usedDefaultRegion: state.location.usedDefaultRegion,
    // Keeps who selected the places already chosen: the agent in this run,
    // or claim linking before it.
    agentSelected: current.method === 'AMBIGUITY_AGENT',
    claimLinkingSelected: current.method === 'CLAIM_LINKING',
    defaultRegionId: state.message.defaultRegionId,
    ambiguousReason: `ambiguity_agent:${[...new Set(reasons)].join(',')}`,
    thinkingSummary: current.thinkingSummary ?? null,
    evidence: current.evidence ?? null,
  });
}

/**
 * Deterministic claims that waited only for the agent (top-tier tie was the
 * gate's one objection): a resolved tie makes the message AGENT-resolved,
 * and complete claims make it ACTIONABLE, as `classify` does for
 * deterministic claims. A tie the agent could not resolve leaves its claim
 * without a place, so it produces no signal; the other claims keep theirs.
 */
function finishAmbiguityOnlyClaims(state: ProcessingState): void {
  if (state.llm.used) {
    state.decision.resolutionMethod = ResolutionMethod.AGENT;
  }
  const claims = state.claims.resolved;
  if (claims.length > 0 && claims.every(shouldPersistClaim)) {
    state.decision.messageDecision = MessageDecision.ACTIONABLE;
    state.decision.messageClass = messageClassFromClaims(claims);
    state.decision.confidence = 1;
  }
}

function ambiguousPhraseGroups(
  state: ProcessingState,
): IndexedLocationPhrase[][] {
  const byPhrase = new Map<string, IndexedLocationPhrase[]>();
  for (const hit of state.location.ambiguousHits) {
    const list = byPhrase.get(hit.normalizedPhrase) ?? [];
    list.push(hit);
    byPhrase.set(hit.normalizedPhrase, list);
  }
  return [...byPhrase.values()];
}

/**
 * Records the selection on the current mention occurrence the claim is linked
 * to: by its span, or, for a claim without a span, the single current
 * occurrence of the selected phrase with that text. The pipeline runs this
 * node after Local RAG, so the stage is POST_LOCAL_RAG. A REPLY claim or an
 * ambiguous text match records nothing.
 */
function recordSelectionForClaim(
  state: ProcessingState,
  claim: ResolvedClaim,
  hit: IndexedLocationPhrase,
): void {
  const stage = LocationResolutionStage.POST_LOCAL_RAG;
  const source = claim.locationSource ?? ClaimLocationSource.CURRENT;
  if (source !== ClaimLocationSource.CURRENT) {
    return;
  }
  const { start, end, text } = claim.locationMention;
  if (start != null && end != null) {
    recordCurrentMentionSelection(state, {
      start,
      end,
      regionId: hit.region.id,
      stage,
    });
    return;
  }
  const matches = state.extraction.locationMentions.filter(
    (mention) =>
      mention.normalizedPhrase === hit.normalizedPhrase &&
      mention.text === text,
  );
  const [only] = matches;
  if (matches.length === 1 && only) {
    recordCurrentMentionSelection(state, {
      start: only.start,
      end: only.end,
      regionId: hit.region.id,
      stage,
    });
  }
}
