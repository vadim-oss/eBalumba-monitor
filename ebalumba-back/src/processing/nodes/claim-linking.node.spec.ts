import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  MessageClass,
  MessageDecision,
  RagShadowGateDecision,
  ResolutionMethod,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import { AppConfig } from '../../common/config/app-config.service';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { ProcessingState } from '../state/processing-state';
import { AMBIGUITY_AGENT_CLAIMS_REASON } from '../claims/deterministic-claim-gate';
import { ClaimLinkingNode } from './claim-linking.node';
import { LlmSkipReason } from '../llm-skip-reason';
import {
  AiBudgetExceededError,
  AiProviderTimeoutError,
} from '../../ai/providers/ai-provider.errors';
import { runNode } from './pipeline-node';

describe('ClaimLinkingNode.shouldRun', () => {
  const node = new ClaimLinkingNode(
    { understand: jest.fn() } as never,
    {
      ai: { enabled: () => true },
      processing: { maxMessageAgeMs: () => 0 },
    } as unknown as AppConfig,
  );

  function stateNeedingLlm(): ProcessingState {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Lightning somewhere near the coast',
    } as RawMessage);
    state.claims.needLlm = true;
    return state;
  }

  it('runs when the claims still need the LLM', () => {
    const state = stateNeedingLlm();
    expect(node.shouldRun(state)).toBe(true);
    expect(node.skipReason(state)).toBeNull();
  });

  it('skips a message resolved by local RAG', () => {
    const state = stateNeedingLlm();
    state.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
    expect(node.shouldRun(state)).toBe(false);
    expect(node.skipReason(state)).toBe('resolved by local RAG');
  });

  it('skips a final local RAG decision', () => {
    const state = stateNeedingLlm();
    state.rag.decision = RagShadowGateDecision.ACCEPTED_ACTIONABLE;
    expect(node.skipReason(state)).toBe('local RAG decision is final');
  });

  it('skips a message finalized before retrieval', () => {
    const state = stateNeedingLlm();
    state.decision.deterministicFinalizationEligible = true;
    expect(node.shouldRun(state)).toBe(false);
    expect(node.skipReason(state)).toBe('finalized before local RAG');
  });

  it('skips claims the gate sent to the ambiguity agent', () => {
    const state = stateNeedingLlm();
    state.claims.linkReason = AMBIGUITY_AGENT_CLAIMS_REASON;
    expect(node.shouldRun(state)).toBe(false);
    expect(node.skipReason(state)).toBe('routed to the ambiguity agent');
  });

  it('skips a message whose claims are complete without the LLM', () => {
    const state = stateNeedingLlm();
    state.claims.needLlm = false;
    state.decision.resolutionMethod = ResolutionMethod.DETERMINISTIC;
    state.claims.resolved = [
      {
        index: 0,
        kind: SignalKind.THREAT,
        action: ThreatAction.START,
        threatType: ThreatType.STORM_LIGHTNING,
        locationMention: {
          text: 'port aldin',
          start: 0,
          end: 10,
          role: LocationMentionRole.TARGET,
        },
        location: {
          countryId: null,
          stateId: 'SOUTHPORT',
          communityId: 'community-port-aldin',
          settlementId: null,
        },
        evidenceText: 'lightning over port aldin',
        locationConfidence: 0.9,
        threatConfidence: 0.9,
        relationConfidence: 0.9,
        totalConfidence: 0.9,
        reasoningSummary: 'deterministic',
        movementDirection: null,
        locationSource: ClaimLocationSource.CURRENT,
        contextRelation: ClaimContextRelation.NONE,
        mentionedModels: [],
      },
    ];
    expect(node.skipReason(state)).toBe('claims complete without the LLM');
  });
});

describe('ClaimLinkingNode', () => {
  it('does not call the LLM after verified non-actionable local RAG', async () => {
    const understand = jest.fn();
    const node = new ClaimLinkingNode(
      { understand } as never,
      {
        ai: { enabled: () => true },
        processing: { maxMessageAgeMs: () => 0 },
      } as unknown as AppConfig,
    );
    const state = new ProcessingState({
      id: 'weather',
      text: 'Port Aldin, it is sunny and warm outside right now',
    } as RawMessage);
    state.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
    state.rag.decision = RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE;
    state.decision.messageDecision = MessageDecision.NON_ACTIONABLE;
    state.decision.messageClass = MessageClass.WEATHER;
    state.claims.needLlm = true;
    await runNode(node, state);
    expect(understand).not.toHaveBeenCalled();
  });

  it('invokes the claim-linking call once when understanding is still required', async () => {
    const understand = jest.fn(async () => ({
      decision: MessageDecision.ACTIONABLE,
      messageClass: MessageClass.THREAT,
      decisionConfidence: 0.9,
      claims: [],
      unknownMentions: [],
      evidence: 'x',
    }));
    const node = new ClaimLinkingNode(
      { understand } as never,
      {
        ai: { enabled: () => true },
        processing: { maxMessageAgeMs: () => 0 },
      } as unknown as AppConfig,
    );
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Oakridge take shelter, lightning heading toward the city',
    } as RawMessage);
    state.claims.needLlm = true;
    await node.execute(state);
    expect(understand).toHaveBeenCalledTimes(1);
    expect(state.llm.claimLinkingInvoked).toBe(true);
    expect(state.decision.resolutionMethod).toBe(ResolutionMethod.LLM);
    expect(state.llm.skipReason).toBeNull();
  });

  describe('records why the LLM gave no answer', () => {
    function needingLlm(): ProcessingState {
      const state = new ProcessingState({
        id: 'raw-2',
        text: 'tornado in the north of Lakeshire heading toward Highmoor',
      } as RawMessage);
      state.claims.needLlm = true;
      return state;
    }

    it.each([
      ['budget', new AiBudgetExceededError(), LlmSkipReason.AI_BUDGET_EXCEEDED],
      [
        'timeout',
        new AiProviderTimeoutError('gemini', 'model', 30000),
        LlmSkipReason.TIMEOUT,
      ],
      [
        'provider error',
        new Error('503 Service Unavailable'),
        LlmSkipReason.PROVIDER_ERROR,
      ],
    ])('%s', async (_name, thrown, reason) => {
      const node = new ClaimLinkingNode(
        {
          understand: jest.fn(async () => {
            throw thrown;
          }),
        } as never,
        {
          ai: { enabled: () => true },
          processing: { maxMessageAgeMs: () => 0 },
        } as unknown as AppConfig,
      );
      const state = needingLlm();

      await node.execute(state);

      expect(state.llm.skipReason).toBe(reason);
      expect(state.llm.used).toBe(false);
    });

    it('ai_disabled', async () => {
      const understand = jest.fn();
      const node = new ClaimLinkingNode(
        { understand } as never,
        {
          ai: { enabled: () => false },
          processing: { maxMessageAgeMs: () => 0 },
        } as unknown as AppConfig,
      );
      const state = needingLlm();

      await node.execute(state);

      expect(understand).not.toHaveBeenCalled();
      expect(state.llm.skipReason).toBe(LlmSkipReason.AI_DISABLED);
    });
  });
});
