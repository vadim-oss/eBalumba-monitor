import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import {
  isIncompleteCurrentParse,
  REPLY_CONTEXT_LLM_REASON,
  retrievalSkipReason,
  shouldAttemptLocalRag,
  shouldLoadReplyContextChain,
  shouldWaitForMissingReplyParent,
} from './reply-context-routing';
import { AMBIGUITY_AGENT_CLAIMS_REASON } from './deterministic-claim-gate';
import { ProcessingState } from '../state/processing-state';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';

function claim(overrides: Partial<ResolvedClaim> = {}): ResolvedClaim {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    locationMention: {
      text: 'port aldin',
      start: 19,
      end: 29,
      role: LocationMentionRole.TARGET,
    },
    location: {
      countryId: null,
      stateId: 'state-southport',
      communityId: 'community-port-aldin',
      settlementId: null,
    },
    evidenceText: 'Tornado heading to Port Aldin',
    locationConfidence: 0.9,
    threatConfidence: 0.88,
    relationConfidence: 0.9,
    totalConfidence: 0.8,
    reasoningSummary: 'deterministic',
    movementDirection: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: [],
    ...overrides,
  };
}

describe('isIncompleteCurrentParse', () => {
  it('treats no claims as incomplete', () => {
    expect(isIncompleteCurrentParse([])).toBe(true);
    expect(REPLY_CONTEXT_LLM_REASON).toBe('reply_context_required');
  });

  it('treats a missing threatType, location or action as incomplete', () => {
    expect(
      isIncompleteCurrentParse([claim({ threatType: ThreatType.UNKNOWN })]),
    ).toBe(true);
    expect(
      isIncompleteCurrentParse([
        claim({
          location: {
            countryId: null,
            stateId: null,
            communityId: null,
            settlementId: null,
          },
        }),
      ]),
    ).toBe(true);
    expect(
      isIncompleteCurrentParse([claim({ action: ThreatAction.UNKNOWN })]),
    ).toBe(true);
  });

  it('treats a complete claim as complete', () => {
    expect(isIncompleteCurrentParse([claim()])).toBe(false);
  });
});

describe('shouldLoadReplyContextChain', () => {
  it('loads a chain for every reply, complete claims or not', () => {
    const complete = new ProcessingState({
      id: 'child',
      text: 'Tornado heading to Port Aldin',
      replyToExternalMessageId: 'ctx-001',
    } as RawMessage);
    complete.claims.resolved = [claim()];
    expect(shouldLoadReplyContextChain(complete)).toBe(true);

    const incomplete = new ProcessingState({
      id: 'child',
      text: '???',
      replyToExternalMessageId: 'ctx-001',
    } as RawMessage);
    expect(shouldLoadReplyContextChain(incomplete)).toBe(true);
  });

  it('loads nothing for a message that is not a reply', () => {
    const plain = new ProcessingState({
      id: 'plain',
      text: 'Tornado heading to Port Aldin',
      replyToExternalMessageId: null,
    } as RawMessage);
    expect(shouldLoadReplyContextChain(plain)).toBe(false);
  });
});

describe('retrievalSkipReason', () => {
  it('leaves an open message to Local RAG and the LLM', () => {
    const state = new ProcessingState({
      id: 'open',
      text: 'to port aldin',
    } as RawMessage);
    expect(retrievalSkipReason(state)).toBeNull();
    expect(shouldAttemptLocalRag(state)).toBe(true);
  });

  it('skips retrieval for a message finalized before it', () => {
    const state = new ProcessingState({
      id: 'wire',
      text: 'ALERT | Northfield | STORM_TORNADO | ACTIVE',
    } as RawMessage);
    state.decision.deterministicFinalizationEligible = true;
    expect(retrievalSkipReason(state)).toBe('finalized before local RAG');
    expect(shouldAttemptLocalRag(state)).toBe(false);
  });

  it('skips retrieval for claims routed to the ambiguity agent', () => {
    const state = new ProcessingState({
      id: 'tie',
      text: 'tornado toward millbrook',
    } as RawMessage);
    state.claims.linkReason = AMBIGUITY_AGENT_CLAIMS_REASON;
    expect(retrievalSkipReason(state)).toBe('routed to the ambiguity agent');
    expect(shouldAttemptLocalRag(state)).toBe(false);
  });
});

describe('shouldWaitForMissingReplyParent', () => {
  it('does not wait when a self-contained child is missing its parent', () => {
    expect(shouldWaitForMissingReplyParent('missing', [claim()])).toBe(false);
  });

  it('waits when an incomplete child is missing its parent', () => {
    expect(shouldWaitForMissingReplyParent('missing', [])).toBe(true);
  });

  it('does not wait when the parent is resolved, skipped or absent', () => {
    expect(shouldWaitForMissingReplyParent('resolved', [])).toBe(false);
    expect(shouldWaitForMissingReplyParent('none', [])).toBe(false);
    expect(shouldWaitForMissingReplyParent('skipped', [])).toBe(false);
  });
});
