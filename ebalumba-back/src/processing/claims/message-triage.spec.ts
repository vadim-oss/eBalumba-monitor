import {
  MessageClass,
  MessageDecision,
  SignalKind,
  ThreatType,
} from '../../common/enums';
import {
  persistableActionableClaims,
  reconcileUnderstanding,
  shouldCreateSignals,
} from './message-triage';
import { ProcessingState } from '../state/processing-state';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';

function threatClaim(confidence = 0.8): ResolvedClaim {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action: 'START',
    threatType: ThreatType.STORM_WIND,
    locationMention: { text: 'port aldin', start: 9, end: 19, role: 'TARGET' },
    location: {
      countryId: null,
      stateId: null,
      communityId: 'community-port-aldin',
      settlementId: null,
    },
    evidenceText: 'x',
    locationConfidence: 0.9,
    threatConfidence: confidence,
    relationConfidence: 0.9,
    totalConfidence: 0.8,
    reasoningSummary: 't',
  } as never;
}

describe('message-triage', () => {
  it('does not treat empty claims as NON_ACTIONABLE', () => {
    const reconciled = reconcileUnderstanding({
      decision: MessageDecision.UNRESOLVED,
      messageClass: MessageClass.UNCERTAIN,
      claims: [],
      decisionConfidence: 0.4,
    });
    expect(reconciled.decision).toBe(MessageDecision.UNRESOLVED);
    expect(reconciled.claims).toEqual([]);
  });

  it('forces weather and ads to NON_ACTIONABLE with no claims', () => {
    const weather = reconcileUnderstanding({
      decision: MessageDecision.NON_ACTIONABLE,
      messageClass: MessageClass.WEATHER,
      claims: [threatClaim()],
      decisionConfidence: 0.9,
    });
    expect(weather.decision).toBe(MessageDecision.NON_ACTIONABLE);
    expect(weather.claims).toEqual([]);
    const ad = reconcileUnderstanding({
      decision: MessageDecision.ACTIONABLE,
      messageClass: MessageClass.ADVERTISEMENT,
      claims: [threatClaim()],
      decisionConfidence: 0.9,
    });
    expect(ad.decision).toBe(MessageDecision.NON_ACTIONABLE);
    expect(ad.messageClass).toBe(MessageClass.ADVERTISEMENT);
    expect(ad.claims).toEqual([]);
  });

  it('keeps an unknown model as UNRESOLVED when broad type confidence is low', () => {
    const reconciled = reconcileUnderstanding({
      decision: MessageDecision.ACTIONABLE,
      messageClass: MessageClass.THREAT,
      claims: [threatClaim(0.2)],
      decisionConfidence: 0.4,
    });
    expect(reconciled.decision).toBe(MessageDecision.UNRESOLVED);
    expect(persistableActionableClaims([threatClaim(0.2)])).toEqual([]);
  });

  it('does not create signals for NON_ACTIONABLE weather', () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'sunny and warm, light breeze',
    } as RawMessage);
    state.decision.messageDecision = MessageDecision.NON_ACTIONABLE;
    state.decision.messageClass = MessageClass.WEATHER;
    state.claims.resolved = [threatClaim()];
    expect(shouldCreateSignals(state)).toBe(false);
  });
});
