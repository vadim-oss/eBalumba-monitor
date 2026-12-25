import {
  LocationMentionRole,
  MessageDecision,
  RagShadowGateDecision,
  ResolutionMethod,
  SignalKind,
  ThreatType,
} from '../../common/enums';
import { AppConfig } from '../../common/config/app-config.service';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { ProcessingState } from '../state/processing-state';
import { AmbiguityResolutionNode } from './ambiguity-resolution.node';
import { LlmSkipReason } from '../llm-skip-reason';
import { AiBudgetExceededError } from '../../ai/providers/ai-provider.errors';
import { runNode } from './pipeline-node';

function nodeWith(resolve: jest.Mock): AmbiguityResolutionNode {
  return new AmbiguityResolutionNode(
    { resolve } as never,
    {
      ai: { enabled: () => true },
      processing: { maxMessageAgeMs: () => 0 },
    } as unknown as AppConfig,
  );
}

describe('AmbiguityResolutionNode.shouldRun', () => {
  const node = nodeWith(jest.fn());

  it('skips when the claim-linking LLM already ran', () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Tornado heading to Port Aldin',
    } as RawMessage);
    state.llm.claimLinkingInvoked = true;
    state.location.ambiguousHits = [
      { normalizedPhrase: 'port aldin' } as never,
    ];
    expect(node.shouldRun(state)).toBe(false);
    expect(node.skipReason(state)).toBe('claim-linking LLM already ran');
  });

  it('skips when there is no claim that still needs a location', () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'no claim here',
    } as RawMessage);
    state.location.ambiguousHits = [
      { normalizedPhrase: 'port aldin' } as never,
    ];
    state.claims.resolved = [];
    expect(node.shouldRun(state)).toBe(false);
    expect(node.skipReason(state)).toBe('no claim needs an ambiguous place');
  });

  it('skips after a NON_ACTIONABLE decision', () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'discounts',
    } as RawMessage);
    state.decision.messageDecision = MessageDecision.NON_ACTIONABLE;
    state.location.ambiguousHits = [
      { normalizedPhrase: 'port aldin' } as never,
    ];
    expect(node.skipReason(state)).toBe('message is non-actionable');
  });

  it('skips after LOCAL_RAG', () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Tornado heading to Port Aldin',
    } as RawMessage);
    state.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
    state.location.ambiguousHits = [
      { normalizedPhrase: 'port aldin' } as never,
    ];
    expect(node.skipReason(state)).toBe('resolved by local RAG');
  });

  it('skips when the local RAG decision is final', () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Tornado heading to Port Aldin',
    } as RawMessage);
    state.rag.decision = RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE;
    state.location.ambiguousHits = [
      { normalizedPhrase: 'port aldin' } as never,
    ];
    expect(node.skipReason(state)).toBe('local RAG decision is final');
  });

  it('runs when a TARGET claim is still missing a location', () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Wildfire at Millbrook',
    } as RawMessage);
    state.location.ambiguousHits = [{ normalizedPhrase: 'millbrook' } as never];
    state.claims.resolved = [
      {
        index: 0,
        kind: SignalKind.THREAT,
        action: 'START',
        threatType: ThreatType.WILDFIRE,
        locationMention: {
          text: 'millbrook',
          start: 12,
          end: 21,
          role: LocationMentionRole.TARGET,
        },
        location: {
          countryId: null,
          stateId: null,
          communityId: null,
          settlementId: null,
        },
        evidenceText: 'x',
        locationConfidence: 0.2,
        threatConfidence: 0.9,
        relationConfidence: 0.5,
        totalConfidence: 0.4,
        reasoningSummary: 't',
      } as never,
    ];
    expect(node.shouldRun(state)).toBe(true);
    expect(node.skipReason(state)).toBeNull();
  });
});

describe('AmbiguityResolutionNode', () => {
  it('records why the ambiguity resolver gave no answer', async () => {
    const node = new AmbiguityResolutionNode(
      {
        resolve: jest.fn(async () => {
          throw new AiBudgetExceededError();
        }),
      } as never,
      {
        ai: { enabled: () => true },
        processing: { maxMessageAgeMs: () => 0 },
      } as unknown as AppConfig,
    );
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Wildfire at Millbrook',
    } as RawMessage);
    state.location.ambiguousHits = [{ normalizedPhrase: 'millbrook' } as never];
    state.claims.resolved = [
      {
        index: 0,
        kind: SignalKind.THREAT,
        action: 'START',
        threatType: ThreatType.WILDFIRE,
        locationMention: {
          text: 'millbrook',
          start: 12,
          end: 21,
          role: LocationMentionRole.TARGET,
        },
        location: {
          countryId: null,
          stateId: null,
          communityId: null,
          settlementId: null,
        },
        evidenceText: 'x',
        locationConfidence: 0.2,
        threatConfidence: 0.9,
        relationConfidence: 0.5,
        totalConfidence: 0.4,
        reasoningSummary: 't',
      } as never,
    ];

    await node.execute(state);

    expect(state.llm.skipReason).toBe(LlmSkipReason.AI_BUDGET_EXCEEDED);
  });

  it('does not invoke the agent after a NON_ACTIONABLE decision', async () => {
    const resolve = jest.fn();
    const node = nodeWith(resolve);
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'discounts',
    } as RawMessage);
    state.decision.messageDecision = MessageDecision.NON_ACTIONABLE;
    state.location.ambiguousHits = [
      { normalizedPhrase: 'port aldin' } as never,
    ];
    await runNode(node, state);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('does not invoke the agent after LOCAL_RAG', async () => {
    const resolve = jest.fn();
    const node = nodeWith(resolve);
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Tornado heading to Port Aldin',
    } as RawMessage);
    state.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
    state.location.ambiguousHits = [
      { normalizedPhrase: 'port aldin' } as never,
    ];
    await runNode(node, state);
    expect(resolve).not.toHaveBeenCalled();
  });
});
