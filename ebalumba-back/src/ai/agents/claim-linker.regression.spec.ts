import {
  InfoHorizon,
  LocationMentionRole,
  MessageClass,
  MessageDecision,
  RegionType,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { LocationMentionRoleSource } from '../../processing/claims/location-mention-roles';
import { ProcessingState } from '../../processing/state/processing-state';
import type { IndexedLocationPhrase } from '../../geo/location-alias-index';
import type { LlmBatchCoordinator } from '../batch/llm-batch.coordinator';
import { ClaimLinker } from './claim-linker';

/**
 * Regression cases of the claim linker around a fixed LLM answer: the
 * agent must pass multi-location, INFO-horizon and SERVICE answers through
 * unchanged whatever rules the prompt carries.
 */
function community(
  id: string,
  phrase: string,
  stateId: string,
): IndexedLocationPhrase {
  return {
    origin: 'ALIAS',
    alias: { id: `alias-${id}`, phrase },
    region: {
      id,
      type: RegionType.COMMUNITY,
      name: phrase,
      parentId: stateId,
      code: null,
      districtName: null,
    },
    community: { id, type: RegionType.COMMUNITY, parentId: stateId },
    state: { id: stateId, type: RegionType.STATE },
    normalizedPhrase: phrase,
    firstToken: phrase.split(' ')[0],
  } as never;
}

function stateWith(
  text: string,
  targets: Array<{ hit: IndexedLocationPhrase; surface: string }>,
): ProcessingState {
  const state = new ProcessingState({
    id: 'raw-regression',
    text,
    sourceId: 'source-1',
  } as RawMessage);
  state.normalization.text = text;
  state.extraction.locationMentions = targets.map(({ hit, surface }) => ({
    start: text.indexOf(surface),
    end: text.indexOf(surface) + surface.length,
    text: hit.normalizedPhrase,
    normalizedPhrase: hit.normalizedPhrase,
    resolvedHit: hit,
    candidates: [hit],
    role: LocationMentionRole.TARGET,
    roleSource: LocationMentionRoleSource.PATH,
  }));
  return state;
}

function agentAnswering(data: unknown): ClaimLinker {
  return new ClaimLinker({
    invoke: jest.fn(async () => ({
      data,
      thinkingSummary: null,
      usage: null,
      finishReason: 'STOP',
      rawMessage: null,
      cacheHit: false,
      llmCallId: 'call-1',
      provider: 'gemini',
      model: 'gemini-test',
    })),
  } as unknown as LlmBatchCoordinator);
}

function claim(overrides: Record<string, unknown>) {
  return {
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    evidenceText: 'x',
    relationConfidence: 0.9,
    reasoningSummary: 'r',
    unresolved: false,
    locationRole: LocationMentionRole.TARGET,
    ...overrides,
  };
}

const PORT_ALDIN = community(
  'community-port-aldin',
  'port aldin',
  'state-southport',
);
const HAVENFORD = community(
  'community-havenford',
  'havenford',
  'state-westhaven',
);

describe('ClaimLinker regression cases', () => {
  it('keeps one claim per location for one threat over several locations', async () => {
    const text = 'high winds toward Port Aldin and Havenford';
    const state = stateWith(text, [
      { hit: PORT_ALDIN, surface: 'Port Aldin' },
      { hit: HAVENFORD, surface: 'Havenford' },
    ]);
    const agent = agentAnswering({
      decision: 'ACTIONABLE',
      messageClass: 'THREAT',
      decisionConfidence: 0.9,
      claims: [
        claim({
          locationMentionText: 'port aldin',
          regionId: PORT_ALDIN.region.id,
        }),
        claim({
          locationMentionText: 'havenford',
          regionId: HAVENFORD.region.id,
        }),
      ],
      unknownMentions: [],
      evidence: 'high winds over two cities',
    });

    const result = await agent.understand(state);

    expect(result.decision).toBe(MessageDecision.ACTIONABLE);
    expect(result.claims.map((item) => item.location.communityId)).toEqual([
      PORT_ALDIN.region.id,
      HAVENFORD.region.id,
    ]);
    expect(state.llm.provider).toBe('gemini');
  });

  it('keeps an INFO forecast with its horizon and minutes', async () => {
    const text = 'Possible flash flood in Port Aldin within 2-3 hours';
    const portAldin = community(
      'community-port-aldin',
      'port aldin',
      'state-southport',
    );
    const state = stateWith(text, [{ hit: portAldin, surface: 'Port Aldin' }]);
    const agent = agentAnswering({
      decision: 'ACTIONABLE',
      messageClass: 'INFO',
      decisionConfidence: 0.8,
      claims: [
        claim({
          kind: SignalKind.INFO,
          threatType: ThreatType.FLOOD,
          locationMentionText: 'port aldin',
          regionId: portAldin.region.id,
          infoHorizon: InfoHorizon.SHORT_LIVED,
          earliestMinutes: 120,
          latestMinutes: 180,
        }),
      ],
      unknownMentions: [],
      evidence: 'forecast',
    });

    const result = await agent.understand(state);

    expect(result.messageClass).toBe(MessageClass.INFO);
    expect(result.claims).toEqual([
      expect.objectContaining({
        kind: SignalKind.INFO,
        infoHorizon: InfoHorizon.SHORT_LIVED,
        earliestMinutes: 120,
        latestMinutes: 180,
      }),
    ]);
  });

  it('passes a SERVICE / NON_ACTIONABLE answer through with no claims', async () => {
    const text =
      '🟡 Port Aldin District (Southport)\nYellow alert level. Head to shelter!';
    const state = stateWith(text, []);
    const agent = agentAnswering({
      decision: 'NON_ACTIONABLE',
      messageClass: 'SERVICE',
      decisionConfidence: 0.95,
      claims: [],
      unknownMentions: [],
      evidence: 'official alert status relay',
    });

    const result = await agent.understand(state);

    expect(result.decision).toBe(MessageDecision.NON_ACTIONABLE);
    expect(result.messageClass).toBe(MessageClass.SERVICE);
    expect(result.claims).toEqual([]);
  });
});
