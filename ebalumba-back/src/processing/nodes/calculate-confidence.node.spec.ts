import { CalculateConfidenceNode } from './calculate-confidence.node';
import { runNode } from './pipeline-node';
import { ConfidenceService } from '../../threat/confidence.service';
import { ProcessingState } from '../state/processing-state';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  ResolutionMethod,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';

describe('CalculateConfidenceNode', () => {
  it('writes totalConfidence without changing threatConfidence', async () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'tornado',
      sourceId: 'source-1',
    } as RawMessage);
    state.message.sourceWeight = 0.8;
    state.claims.resolved = [
      {
        index: 0,
        kind: SignalKind.THREAT,
        action: ThreatAction.START,
        threatType: ThreatType.STORM_WIND,
        locationMention: {
          text: 'port aldin',
          start: 0,
          end: 10,
          role: LocationMentionRole.TARGET,
        },
        location: {
          countryId: null,
          stateId: 'state-1',
          communityId: 'community-1',
          settlementId: null,
        },
        evidenceText: 'tornado heading to port aldin',
        locationConfidence: 0.9,
        threatConfidence: 0.88,
        relationConfidence: 0.5,
        totalConfidence: 0,
        reasoningSummary: 'rule',
        movementDirection: null,
        locationSource: ClaimLocationSource.CURRENT,
        contextRelation: ClaimContextRelation.NONE,
        mentionedModels: [],
      },
    ];

    await new CalculateConfidenceNode(new ConfidenceService()).execute(state);

    expect(state.claims.resolved[0].threatConfidence).toBe(0.88);
    expect(state.claims.resolved[0].totalConfidence).toBeCloseTo(0.4);
  });

  it('does not run for LOCAL_RAG claims', async () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'tornado',
      sourceId: 'source-1',
    } as RawMessage);
    state.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
    state.message.sourceWeight = 0.8;
    state.claims.resolved = [
      {
        index: 0,
        kind: SignalKind.THREAT,
        action: ThreatAction.START,
        threatType: ThreatType.STORM_WIND,
        locationMention: {
          text: 'port aldin',
          start: 0,
          end: 10,
          role: LocationMentionRole.TARGET,
        },
        location: {
          countryId: null,
          stateId: 'state-1',
          communityId: 'community-1',
          settlementId: null,
        },
        evidenceText: 'tornado heading to port aldin',
        locationConfidence: 0.9,
        threatConfidence: 0.88,
        relationConfidence: 0.5,
        totalConfidence: 0.42,
        reasoningSummary: 'LOCAL_RAG',
        movementDirection: null,
        locationSource: ClaimLocationSource.CURRENT,
        contextRelation: ClaimContextRelation.NONE,
        mentionedModels: [],
      },
    ];
    const node = new CalculateConfidenceNode(new ConfidenceService());
    expect(node.shouldRun(state)).toBe(false);
    expect(node.skipReason(state)).toBe('resolved by local RAG');
    await runNode(node, state);
    expect(state.claims.resolved[0].totalConfidence).toBe(0.42);
  });
});
