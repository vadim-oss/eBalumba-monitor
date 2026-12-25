import {
  AliasKind,
  SeedOrigin,
  MessageClass,
  MessageDecision,
  RegionType,
  ResolutionMethod,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../common/enums';
import { LocationAlias } from '../geo/entities/location-alias.entity';
import { Region } from '../geo/entities/region.entity';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { LocationAliasIndexService } from '../geo/location-alias-index.service';
import { buildLocationAliasIndex } from '../geo/location-alias-index';
import { ProcessingState } from './state/processing-state';
import { LookupAliasesNode } from './nodes/lookup-aliases.node';
import { ResolveLocationNode } from './nodes/resolve-location.node';
import { DeterministicExtractionNode } from './nodes/deterministic-extraction.node';
import { LinkClaimsNode } from './nodes/link-claims.node';
import { ClassifyThreatNode } from './nodes/classify-threat.node';
import { CalculateConfidenceNode } from './nodes/calculate-confidence.node';
import { AmbiguityResolutionNode } from './nodes/ambiguity-resolution.node';
import { ValidateNode } from './nodes/validate.node';
import { normalizeMessageText } from './nodes/normalize-message.node';
import { ConfidenceService } from '../threat/confidence.service';
import type { AmbiguityResolverAgent } from '../ai/agents/ambiguity-resolver.agent';
import { AppConfig } from '../common/config/app-config.service';
import { Signal } from '../threat/entities/signal.entity';
import { runNode } from './nodes/pipeline-node';
import {
  DETERMINISTIC_FINALIZE_ON,
  DETERMINISTIC_FINALIZE_ON_AI_ON,
} from './testing/processing-config.fixture';
import { signalServiceOver } from '../threat/testing/signal-service.fixture';

const PORT_ALDIN_COMMUNITY = 'PORT_ALDIN';
const BAYSIDE_CITY = 'BAYSIDE';
const CEDARFIELD = 'CEDARFIELD';

function region(overrides: Partial<Region>): Region {
  return {
    id: 'region',
    name: 'Name',
    type: RegionType.COMMUNITY,
    parentId: null,
    code: null,
    officialRegionCode: null,
    districtName: null,
    threatCoverageParentId: null,
    geometry: null,
    center: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function alias(overrides: Partial<LocationAlias>): LocationAlias {
  return {
    id: 'alias',
    phrase: 'millbrook',
    normalizedPhrase: 'millbrook',
    kind: AliasKind.SETTLEMENT,
    regionId: 'community',
    region: undefined as never,
    scopeStateName: null,
    scopeDistrictName: null,
    scopeSourceId: null,
    confidence: 0.9,
    source: SeedOrigin.SEED,
    createdAt: new Date(),
    lastSeenAt: null,
    updatedAt: new Date(),
    ...overrides,
  };
}

const southportState = region({
  id: 'state-southport',
  type: RegionType.STATE,
  name: 'Southport',
});
const eastmarchState = region({
  id: 'state-eastmarch',
  type: RegionType.STATE,
  name: 'Eastmarch',
});
const portAldinCommunity = region({
  id: 'community-port-aldin',
  code: PORT_ALDIN_COMMUNITY,
  name: 'Port Aldin',
  parentId: southportState.id,
  districtName: 'port aldin district',
});
const baysideCity = region({
  id: 'community-bayside',
  code: BAYSIDE_CITY,
  name: 'Bayside',
  parentId: southportState.id,
  districtName: 'port aldin district',
});
const cedarfield = region({
  id: 'community-cedarfield',
  code: CEDARFIELD,
  name: 'Cedarfield',
  parentId: southportState.id,
  districtName: 'cedarfield district',
});
const ashfordEastmarch = region({
  id: 'community-ashford',
  code: 'ASHFORD',
  name: 'Ashford',
  parentId: eastmarchState.id,
  districtName: 'ashford district',
});

const aliases: LocationAlias[] = [
  alias({
    id: 'alias-the-docks',
    phrase: 'the docks',
    normalizedPhrase: 'the docks',
    kind: AliasKind.COLLOQUIAL,
    regionId: portAldinCommunity.id,
    scopeStateName: 'southport',
  }),
  alias({
    id: 'alias-port-aldin',
    phrase: 'port aldin',
    normalizedPhrase: 'port aldin',
    kind: AliasKind.SETTLEMENT,
    regionId: portAldinCommunity.id,
  }),
  alias({
    id: 'alias-pt-aldin',
    phrase: 'pt aldin',
    normalizedPhrase: 'pt aldin',
    kind: AliasKind.ABBREVIATION,
    regionId: portAldinCommunity.id,
  }),
  alias({
    id: 'alias-bayside',
    phrase: 'bayside',
    normalizedPhrase: 'bayside',
    kind: AliasKind.SETTLEMENT,
    regionId: baysideCity.id,
  }),
  alias({
    id: 'alias-bay-side',
    phrase: 'bay side',
    normalizedPhrase: 'bay side',
    kind: AliasKind.MISSPELLING,
    regionId: baysideCity.id,
  }),
  alias({
    id: 'alias-saltbay',
    phrase: 'saltbay',
    normalizedPhrase: 'saltbay',
    kind: AliasKind.NICKNAME,
    regionId: baysideCity.id,
  }),
  alias({
    id: 'a-millbrook-southport',
    phrase: 'millbrook',
    normalizedPhrase: 'millbrook',
    regionId: cedarfield.id,
  }),
  alias({
    id: 'a-millbrook-eastmarch',
    phrase: 'millbrook',
    normalizedPhrase: 'millbrook',
    regionId: ashfordEastmarch.id,
  }),
];

const regions = [
  southportState,
  eastmarchState,
  portAldinCommunity,
  baysideCity,
  cedarfield,
  ashfordEastmarch,
];

function createIndexService(): LocationAliasIndexService {
  const snapshot = buildLocationAliasIndex(aliases, regions);
  return {
    getSnapshot: jest.fn(async () => snapshot),
    invalidate: jest.fn(),
  } as unknown as LocationAliasIndexService;
}

function createAgentNode(
  agent: Pick<AmbiguityResolverAgent, 'resolve'>,
  aiEnabled = false,
): AmbiguityResolutionNode {
  const appConfig = {
    ai: { enabled: () => aiEnabled, timeoutMs: () => 3000 },
    processing: { maxMessageAgeMs: () => 0 },
  } as unknown as AppConfig;
  return new AmbiguityResolutionNode(
    agent as AmbiguityResolverAgent,
    appConfig,
  );
}

async function runPipeline(params: {
  text: string;
  defaultRegionId?: string | null;
  agent?: Pick<AmbiguityResolverAgent, 'resolve'>;
  aiEnabled?: boolean;
}): Promise<{
  state: ProcessingState;
  signal: Signal | null;
  signals: Signal[];
}> {
  const index = createIndexService();
  const state = new ProcessingState({
    id: 'raw-1',
    text: params.text,
    sourceId: 'source-1',
  } as RawMessage);
  const normalized = normalizeMessageText(params.text);
  state.normalization.text = normalized.normalizedText;
  state.message.defaultRegionId = params.defaultRegionId ?? null;
  state.message.sourceWeight = 0.8;

  await new DeterministicExtractionNode().execute(state);
  await new LookupAliasesNode(index).execute(state);
  await new ResolveLocationNode(index).execute(state);
  await new LinkClaimsNode(
    params.aiEnabled
      ? DETERMINISTIC_FINALIZE_ON_AI_ON
      : DETERMINISTIC_FINALIZE_ON,
  ).execute(state);
  await runNode(new ClassifyThreatNode(), state);
  await runNode(
    createAgentNode(
      params.agent ?? {
        resolve: async () => ({
          status: 'unresolved',
          reason: 'unused',
          thinkingSummary: null,
          evidence: null,
        }),
      },
      params.aiEnabled ?? false,
    ),
    state,
  );
  await runNode(new CalculateConfidenceNode(new ConfidenceService()), state);
  await new ValidateNode().execute(state);

  let nextId = 1;
  const signals = signalServiceOver({
    create: jest.fn((value: Partial<Signal>) => value),
    findOne: jest.fn(async () => null),
    save: jest.fn(async (value: Partial<Signal>) => ({
      id: `signal-${nextId++}`,
      ...value,
    })),
  });
  const saved = await signals.persistFromState(state);
  return { state, signal: saved[0] ?? null, signals: saved };
}

describe('location resolution pipeline', () => {
  it('resolves the state-scoped alias "the docks" with the Port Aldin source default', async () => {
    const { state, signal } = await runPipeline({
      text: 'Wildfire near the docks',
      defaultRegionId: portAldinCommunity.id,
    });

    expect(state.extraction.deterministic?.threatType).toBe(
      ThreatType.WILDFIRE,
    );
    expect(state.claims.hints[0]?.action).toBe(ThreatAction.START);
    expect(
      state.claims.hints.map((claim) => claim.location.communityId),
    ).toEqual([portAldinCommunity.id]);
    expect(state.location.resolution?.method).toBe('ALIAS');
    expect(signal).toMatchObject({
      threatType: ThreatType.WILDFIRE,
      communityIds: [portAldinCommunity.id],
      resolutionMethod: 'DETERMINISTIC',
    });
  });

  it('does not paint the colloquial alias without default region or state', async () => {
    const { state, signal } = await runPipeline({
      text: 'Wildfire near the docks',
    });

    expect(
      state.claims.hints.every((claim) => !claim.location.communityId),
    ).toBe(true);
    expect(state.claims.hints.every((claim) => !claim.location.stateId)).toBe(
      true,
    );
    expect(state.location.resolution?.method).toBe('NONE');
    expect(signal).toBeNull();
  });

  it('resolves "the docks" when its state is in the text', async () => {
    const { state } = await runPipeline({
      text: 'Wildfire near the docks in Southport',
    });

    expect(
      state.claims.hints.map((claim) => claim.location.communityId),
    ).toEqual([portAldinCommunity.id]);
    expect(state.location.resolution?.method).toBe('ALIAS');
  });

  it.each([
    ['Wildfire near Pt Aldin', portAldinCommunity.id, PORT_ALDIN_COMMUNITY],
    ['Wildfire near Bay Side', baysideCity.id, BAYSIDE_CITY],
    ['Wildfire near Saltbay', baysideCity.id, BAYSIDE_CITY],
  ])(
    'maps %s to the expected community',
    async (text, regionId, regionCode) => {
      const { state } = await runPipeline({ text });
      expect(
        state.claims.hints.map((claim) => claim.location.communityId),
      ).toEqual([regionId]);
      expect(state.location.resolution?.method).toBe('ALIAS');
      expect(state.location.resolution?.selected[0]?.regionCode).toBe(
        regionCode,
      );
    },
  );

  it('keeps "Millbrook wildfire" unresolved and persists AMBIGUOUS candidates', async () => {
    const { state, signal } = await runPipeline({
      text: 'Millbrook wildfire',
    });

    expect(state.claims.hints[0]?.threatType).toBe(ThreatType.WILDFIRE);
    expect(
      state.claims.hints.every((claim) => !claim.location.communityId),
    ).toBe(true);
    expect(state.claims.hints.every((claim) => !claim.location.stateId)).toBe(
      true,
    );
    expect(state.location.resolution?.method).toBe('AMBIGUOUS');
    expect(signal).toBeNull();
    expect(state.location.resolution?.ambiguousCandidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          phrase: 'millbrook',
          regionId: cedarfield.id,
          regionCode: CEDARFIELD,
        }),
        expect.objectContaining({
          phrase: 'millbrook',
          regionId: ashfordEastmarch.id,
        }),
      ]),
    );
    expect(state.claims.hints[0]?.kind).toBe(SignalKind.THREAT);
  });

  it('selects Cedarfield when Millbrook is in Southport state', async () => {
    const { state } = await runPipeline({
      text: 'Millbrook wildfire, Southport state',
    });

    expect(
      state.claims.hints.map((claim) => claim.location.communityId),
    ).toEqual([cedarfield.id]);
    expect(state.location.resolution?.method).toBe('ALIAS');
    expect(state.location.resolution?.selected[0]?.regionCode).toBe(CEDARFIELD);
  });

  it('does not match Millbrookside as Millbrook', async () => {
    const { state } = await runPipeline({
      text: 'Millbrookside wildfire',
    });

    expect(
      state.claims.hints.every((claim) => !claim.location.communityId),
    ).toBe(true);
    expect(state.location.ambiguousHits).toEqual([]);
    expect(state.location.resolution?.method).toBe('NONE');
  });

  it('lets a working agent pick exactly one candidate regionId', async () => {
    const { state } = await runPipeline({
      text: 'Millbrook wildfire',
      aiEnabled: true,
      agent: {
        resolve: async () => ({
          status: 'selected',
          regionId: cedarfield.id,
          thinkingSummary:
            'Two Millbrooks; Southport is not mentioned, but I pick Cedarfield.',
          evidence: 'Heuristic pick of Cedarfield among Millbrooks.',
        }),
      },
    });

    expect(
      state.claims.hints.every((claim) => !claim.location.communityId),
    ).toBe(true);
    expect(state.location.resolution?.method).toBe('AMBIGUITY_AGENT');
    expect(
      state.claims.resolved.map((claim) => claim.location.communityId),
    ).toEqual([cedarfield.id]);
    expect(state.decision.resolutionMethod).toBe(ResolutionMethod.AGENT);
  });

  it('keeps the model thinking off an unresolved ambiguous signal', async () => {
    const { state, signal } = await runPipeline({
      text: 'Millbrook wildfire',
      aiEnabled: true,
      agent: {
        resolve: async () => ({
          status: 'unresolved',
          reason: 'model_unresolved',
          thinkingSummary:
            'Four communities share this name; no district is mentioned.',
          evidence: 'Name collision without district.',
        }),
      },
    });

    expect(
      state.claims.hints.every((claim) => !claim.location.communityId),
    ).toBe(true);
    expect(state.location.resolution?.method).toBe('AMBIGUOUS');
    expect(signal).toBeNull();
    expect(state.location.resolution?.thinkingSummary).toBeUndefined();
  });

  it('creates two signals from one threat and two locations', async () => {
    const { state, signals } = await runPipeline({
      text: 'High winds over Port Aldin and Bayside',
    });

    expect(state.claims.hints).toHaveLength(2);
    expect(signals.map((signal) => signal.communityIds)).toEqual([
      [portAldinCommunity.id],
      [baysideCity.id],
    ]);
    expect(
      state.claims.hints.map((claim) => claim.location.communityId).sort(),
    ).toEqual([baysideCity.id, portAldinCommunity.id].sort());
  });

  it('resolves an ambiguous location in only one of several claims', async () => {
    const { state } = await runPipeline({
      text: 'High winds over Port Aldin and Millbrook',
      aiEnabled: true,
      agent: {
        resolve: async (_state, candidates) => {
          const ids = (candidates ?? []).map((item) => item.region.id);
          if (ids.includes(cedarfield.id)) {
            return {
              status: 'selected',
              regionId: cedarfield.id,
              thinkingSummary: 'Pick the Southport Millbrook.',
              evidence: 'Southport source plus Millbrook.',
            };
          }
          return {
            status: 'unresolved',
            reason: 'unused',
            thinkingSummary: null,
            evidence: null,
          };
        },
      },
    });

    expect(state.claims.hints).toHaveLength(2);
    expect(
      state.claims.hints.map((claim) => claim.location.communityId),
    ).toEqual(expect.arrayContaining([portAldinCommunity.id, null]));
  });

  it('does not duplicate signals when the same claims are persisted twice', async () => {
    const index = createIndexService();
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'High winds over Port Aldin and Bayside',
      sourceId: 'source-1',
    } as RawMessage);
    const normalized = normalizeMessageText(state.message.raw.text);
    state.normalization.text = normalized.normalizedText;
    await new DeterministicExtractionNode().execute(state);
    await new LookupAliasesNode(index).execute(state);
    await new ResolveLocationNode(index).execute(state);
    await new LinkClaimsNode(DETERMINISTIC_FINALIZE_ON).execute(state);
    await new ValidateNode().execute(state);
    state.claims.resolved = state.claims.hints;
    state.decision.messageDecision = MessageDecision.ACTIONABLE;
    state.decision.messageClass = MessageClass.THREAT;

    const stored = new Map<string, Signal>();
    const repo = {
      create: jest.fn((value: Partial<Signal>) => value),
      findOne: jest.fn(
        async (opts: { where: { claimFingerprint: string } }) => {
          return stored.get(opts.where.claimFingerprint) ?? null;
        },
      ),
      save: jest.fn(async (value: Signal) => {
        const saved = {
          ...value,
          id: value.id ?? `signal-${stored.size + 1}`,
        };
        stored.set(saved.claimFingerprint, saved);
        return saved;
      }),
    };
    const service = signalServiceOver(repo);
    const first = await service.persistFromState(state);
    const second = await service.persistFromState(state);
    expect(first).toHaveLength(2);
    expect(second).toHaveLength(2);
    expect(second.map((signal) => signal.id).sort()).toEqual(
      first.map((signal) => signal.id).sort(),
    );
  });
});
