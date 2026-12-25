import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  MessageClass,
  MessageDecision,
  ResolutionMethod,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { ProcessingState } from '../state/processing-state';
import { ClassifyThreatNode } from './classify-threat.node';

const LIGHTNING_CLAIM: ResolvedClaim = {
  index: 0,
  kind: SignalKind.THREAT,
  action: ThreatAction.START,
  threatType: ThreatType.STORM_LIGHTNING,
  locationMention: {
    text: 'port aldin',
    start: 15,
    end: 25,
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
};

function undecided(): ProcessingState {
  return new ProcessingState({
    id: 'raw-1',
    text: 'Lightning over Port Aldin',
  } as RawMessage);
}

describe('ClassifyThreatNode', () => {
  const node = new ClassifyThreatNode();

  it('runs for an undecided message', () => {
    expect(node.shouldRun(undecided())).toBe(true);
    expect(node.skipReason(undecided())).toBeNull();
  });

  it('skips a message that is already decided', () => {
    const state = undecided();
    state.decision.messageDecision = MessageDecision.NON_ACTIONABLE;
    expect(node.shouldRun(state)).toBe(false);
    expect(node.skipReason(state)).toBe('message already decided');
  });

  it('skips a message the LLM answered', () => {
    const state = undecided();
    state.llm.used = true;
    expect(node.skipReason(state)).toBe('decided by the LLM');
  });

  it('skips a message resolved by local RAG', () => {
    const state = undecided();
    state.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
    expect(node.skipReason(state)).toBe('resolved by local RAG');
  });

  it('decides complete deterministic claims as ACTIONABLE', async () => {
    const state = undecided();
    state.decision.resolutionMethod = ResolutionMethod.DETERMINISTIC;
    state.claims.resolved = [LIGHTNING_CLAIM];

    await node.execute(state);

    expect(state.decision.messageDecision).toBe(MessageDecision.ACTIONABLE);
    expect(state.decision.messageClass).toBe(MessageClass.THREAT);
    expect(state.decision.confidence).toBe(1);
  });

  it('leaves a message without finalized claims undecided', async () => {
    const state = undecided();

    await node.execute(state);

    expect(state.decision.messageDecision).toBe(MessageDecision.UNRESOLVED);
  });
});
