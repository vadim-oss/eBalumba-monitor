import { RagShadowGateDecision, ResolutionMethod } from '../../common/enums';
import { AppConfig } from '../../common/config/app-config.service';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import type { RagLocalResolutionService } from '../../rag/rag-local-resolution.service';
import { emptyRagQuery } from '../testing/rag-local-resolution.fixture';
import { ProcessingState } from '../state/processing-state';
import { AMBIGUITY_AGENT_CLAIMS_REASON } from '../claims/deterministic-claim-gate';
import { LocalRagResolutionNode } from './local-rag-resolution.node';
import { runNode } from './pipeline-node';

function acceptedResult() {
  return {
    decision: RagShadowGateDecision.ACCEPTED_ACTIONABLE,
    claims: [{ index: 0 }],
    reasons: [],
    neighbors: [{ experienceId: 'n1', score: 0.99 }],
    skeletonConsensus: null,
    conflictingSkeletonMargin: null,
    corpusRevision: 4,
    evaluatorVersion: '1',
    gateConfigHash: 'abc',
    durationMs: 9,
    contextRepresentation: 'q',
  };
}

describe('LocalRagResolutionNode', () => {
  it('does not run for a message finalized before local RAG', async () => {
    const resolveFromState = jest.fn();
    const node = new LocalRagResolutionNode(
      {
        resolveFromState,
        queryFromState: emptyRagQuery,
      } as unknown as RagLocalResolutionService,
      {
        rag: { autoResolveEnabled: () => true },
      } as unknown as AppConfig,
    );
    const state = new ProcessingState({
      id: 'wire',
      text: 'ALERT | Northfield | STORM_TORNADO | ACTIVE',
    } as RawMessage);
    state.decision.deterministicFinalizationEligible = true;

    expect(node.shouldRun(state)).toBe(false);
    expect(node.skipReason(state)).toBe('finalized before local RAG');
    await runNode(node, state);
    expect(resolveFromState).not.toHaveBeenCalled();
  });

  it('does not run for claims the gate sent to the ambiguity agent', async () => {
    const resolveFromState = jest.fn();
    const node = new LocalRagResolutionNode(
      {
        resolveFromState,
        queryFromState: emptyRagQuery,
      } as unknown as RagLocalResolutionService,
      {
        rag: { autoResolveEnabled: () => true },
      } as unknown as AppConfig,
    );
    const state = new ProcessingState({
      id: 'tie',
      text: 'Tornado toward Millbrook',
    } as RawMessage);
    state.claims.linkReason = AMBIGUITY_AGENT_CLAIMS_REASON;

    expect(node.skipReason(state)).toBe('routed to the ambiguity agent');
    await runNode(node, state);
    expect(resolveFromState).not.toHaveBeenCalled();
  });

  it('runs for a message that is not finalized', () => {
    const node = new LocalRagResolutionNode(
      {} as RagLocalResolutionService,
      {} as AppConfig,
    );
    const state = new ProcessingState({
      id: 'plain',
      text: 'to port aldin',
    } as RawMessage);
    expect(node.shouldRun(state)).toBe(true);
  });

  it('keeps the LLM as the next step when auto-resolve is disabled', async () => {
    const resolveFromState = jest.fn();
    const node = new LocalRagResolutionNode(
      {
        resolveFromState,
        queryFromState: emptyRagQuery,
      } as unknown as RagLocalResolutionService,
      {
        rag: { autoResolveEnabled: () => false },
      } as unknown as AppConfig,
    );
    const state = new ProcessingState({
      id: 'child',
      text: 'Tornado heading to Bayside',
      replyToExternalMessageId: 'ctx-001',
    } as RawMessage);
    state.reply.chain = [
      {
        rawMessageId: 'parent',
        externalMessageId: 'ctx-001',
        text: 'Tornado heading to Port Aldin',
        publishedAt: new Date('2026-09-15T10:00:00.000Z'),
        depth: 1,
        relation: 'REPLY',
        locationMentions: [],
      },
    ];
    state.claims.needLlm = true;
    await node.execute(state);
    expect(resolveFromState).not.toHaveBeenCalled();
    expect(state.claims.needLlm).toBe(true);
  });

  it('skips the LLM when the Confidence Gate accepts local claims', async () => {
    const resolveFromState = jest.fn(async () => acceptedResult());
    const node = new LocalRagResolutionNode(
      {
        resolveFromState,
        queryFromState: emptyRagQuery,
      } as unknown as RagLocalResolutionService,
      {
        rag: { autoResolveEnabled: () => true },
      } as unknown as AppConfig,
    );
    const state = new ProcessingState({
      id: 'child',
      text: 'Tornado heading to Bayside',
      replyToExternalMessageId: 'ctx-001',
    } as RawMessage);
    state.reply.chain = [
      {
        rawMessageId: 'parent',
        externalMessageId: 'ctx-001',
        text: 'Tornado heading to Port Aldin',
        publishedAt: new Date('2026-09-15T10:00:00.000Z'),
        depth: 1,
        relation: 'REPLY',
        locationMentions: [],
      },
    ];
    state.claims.needLlm = true;
    await node.execute(state);
    expect(resolveFromState).toHaveBeenCalledTimes(1);
    expect(state.claims.needLlm).toBe(false);
    expect(state.decision.resolutionMethod).toBe(ResolutionMethod.LOCAL_RAG);
    expect(state.rag.gateConfigHash).toBe('abc');
    expect(state.rag.neighbors).toEqual([{ experienceId: 'n1', score: 0.99 }]);
  });

  it('calls embedding for a complete non-reply regex parse without a trusted contract', async () => {
    const resolveFromState = jest.fn(async () => ({
      ...acceptedResult(),
      decision: RagShadowGateDecision.REJECTED,
      claims: [],
    }));
    const node = new LocalRagResolutionNode(
      {
        resolveFromState,
        queryFromState: emptyRagQuery,
      } as unknown as RagLocalResolutionService,
      {
        rag: { autoResolveEnabled: () => true },
      } as unknown as AppConfig,
    );
    const state = new ProcessingState({
      id: 'plain',
      text: 'Tornado heading to Port Aldin',
    } as RawMessage);
    state.claims.hints = [
      {
        index: 0,
        kind: 'THREAT',
        action: 'START',
        threatType: 'STORM_WIND',
        locationMention: {
          text: 'Port Aldin',
          start: 19,
          end: 29,
          role: 'TARGET',
        },
        location: {
          countryId: null,
          stateId: null,
          communityId: 'community-port-aldin',
          settlementId: null,
        },
        evidenceText: 'x',
        locationConfidence: 0.9,
        threatConfidence: 0.9,
        relationConfidence: 0.9,
        totalConfidence: 0.8,
        reasoningSummary: 't',
      } as never,
    ];
    state.claims.resolved = [];
    state.claims.needLlm = true;
    await node.execute(state);
    expect(resolveFromState).toHaveBeenCalledTimes(1);
  });

  it('skips the LLM when verified negatives are auto-ignored', async () => {
    const resolveFromState = jest.fn(async () => ({
      ...acceptedResult(),
      decision: RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE,
      claims: [],
      messageClass: 'WEATHER',
      messageDecision: 'NON_ACTIONABLE',
    }));
    const node = new LocalRagResolutionNode(
      {
        resolveFromState,
        queryFromState: emptyRagQuery,
      } as unknown as RagLocalResolutionService,
      {
        rag: { autoResolveEnabled: () => true },
      } as unknown as AppConfig,
    );
    const state = new ProcessingState({
      id: 'weather',
      text: 'Port Aldin, sunny and warm today',
    } as RawMessage);
    state.claims.needLlm = true;
    await node.execute(state);
    expect(resolveFromState).toHaveBeenCalledTimes(1);
    expect(state.claims.needLlm).toBe(false);
    expect(state.claims.resolved).toEqual([]);
    expect(state.decision.resolutionMethod).toBe(ResolutionMethod.LOCAL_RAG);
    expect(state.decision.messageDecision).toBe('NON_ACTIONABLE');
  });

  it('attempts local RAG for an incomplete non-reply parse', async () => {
    const resolveFromState = jest.fn(async () => ({
      ...acceptedResult(),
      decision: RagShadowGateDecision.REJECTED,
      claims: [],
    }));
    const node = new LocalRagResolutionNode(
      {
        resolveFromState,
        queryFromState: emptyRagQuery,
      } as unknown as RagLocalResolutionService,
      {
        rag: { autoResolveEnabled: () => true },
      } as unknown as AppConfig,
    );
    const state = new ProcessingState({
      id: 'plain',
      text: 'to port aldin',
    } as RawMessage);
    state.claims.needLlm = true;
    await node.execute(state);
    expect(resolveFromState).toHaveBeenCalledTimes(1);
    expect(state.claims.needLlm).toBe(true);
    expect(state.decision.resolutionMethod).not.toBe(
      ResolutionMethod.LOCAL_RAG,
    );
  });
});
