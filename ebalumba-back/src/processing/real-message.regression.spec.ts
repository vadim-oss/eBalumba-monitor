import {
  AliasKind,
  SeedOrigin,
  LocationMentionRole,
  MovementDirection,
  RegionType,
  ResolutionMethod,
  SignalKind,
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
import { ValidateNode } from './nodes/validate.node';
import { normalizeMessageText } from './nodes/normalize-message.node';
import { Signal } from '../threat/entities/signal.entity';
import { ThreatEvent } from '../threat/entities/threat-event.entity';
import { claimFingerprint } from './claims/claim-fingerprint';
import { DETERMINISTIC_FINALIZE_ON } from './testing/processing-config.fixture';
import { signalServiceOver } from '../threat/testing/signal-service.fixture';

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
    phrase: 'phrase',
    normalizedPhrase: 'phrase',
    kind: AliasKind.COLLOQUIAL,
    regionId: 'community',
    region: undefined as never,
    scopeStateName: null,
    scopeDistrictName: null,
    scopeSourceId: null,
    confidence: 0.98,
    source: SeedOrigin.SEED,
    createdAt: new Date(),
    lastSeenAt: null,
    updatedAt: new Date(),
    ...overrides,
  };
}

const lakeshireState = region({
  id: 'state-lakeshire',
  type: RegionType.STATE,
  name: 'Lakeshire',
});
const eastmarchState = region({
  id: 'state-eastmarch',
  type: RegionType.STATE,
  name: 'Eastmarch',
  code: 'EASTMARCH',
});
const northfieldState = region({
  id: 'state-northfield',
  type: RegionType.STATE,
  name: 'Northfield',
  code: 'NORTHFIELD',
});
const southportState = region({
  id: 'state-southport',
  type: RegionType.STATE,
  name: 'Southport',
});
const westhavenState = region({
  id: 'state-westhaven',
  type: RegionType.STATE,
  name: 'Westhaven',
});
const arcadiaCity = region({
  id: 'state-arcadia-city',
  type: RegionType.STATE,
  name: 'Arcadia City',
  code: 'ARCADIA_CITY',
  parentId: null,
});
const mirrorlake = region({
  id: 'community-mirrorlake',
  type: RegionType.COMMUNITY,
  name: 'Mirrorlake community',
  parentId: lakeshireState.id,
});
const lakeshireHarbour = region({
  id: 'community-lakeshire-harbour',
  type: RegionType.COMMUNITY,
  name: 'Lakeshire Harbour community',
  parentId: lakeshireState.id,
});
const harbourOther = region({
  id: 'community-harbour-other',
  type: RegionType.COMMUNITY,
  name: 'Harbour Lane community',
  parentId: southportState.id,
});
const ashford = region({
  id: 'community-ashford',
  type: RegionType.COMMUNITY,
  name: 'Ashford community',
  parentId: eastmarchState.id,
});
const ashfordOther = region({
  id: 'community-ashford-other',
  type: RegionType.COMMUNITY,
  name: 'Ashford village community',
  parentId: southportState.id,
});
const thornbury = region({
  id: 'community-thornbury',
  type: RegionType.COMMUNITY,
  name: 'Thornbury community',
  parentId: eastmarchState.id,
});
const thornburyOther = region({
  id: 'community-thornbury-other',
  type: RegionType.COMMUNITY,
  name: 'Thornbury village community',
  parentId: southportState.id,
});
const redcliff = region({
  id: 'community-redcliff',
  type: RegionType.COMMUNITY,
  name: 'Redcliff community',
  parentId: eastmarchState.id,
});
const willowbank = region({
  id: 'community-willowbank',
  type: RegionType.COMMUNITY,
  name: 'Willowbank community',
  parentId: lakeshireState.id,
});
const portAldinCity = region({
  id: 'community-port-aldin',
  type: RegionType.COMMUNITY,
  name: 'Port Aldin community',
  parentId: southportState.id,
});
const havenfordCity = region({
  id: 'community-havenford',
  type: RegionType.COMMUNITY,
  name: 'Havenford community',
  parentId: westhavenState.id,
});

function phraseAlias(id: string, phrase: string, regionId: string) {
  return alias({ id, phrase, normalizedPhrase: phrase, regionId });
}

const aliases: LocationAlias[] = [
  phraseAlias('a-arcadia-city', 'arcadia city', arcadiaCity.id),
  phraseAlias('a-mirrorlake', 'mirrorlake', mirrorlake.id),
  phraseAlias('a-harbour', 'lakeshire harbour', lakeshireHarbour.id),
  phraseAlias('a-harbour-short', 'harbour', lakeshireHarbour.id),
  phraseAlias('a-harbour-other', 'harbour', harbourOther.id),
  phraseAlias('a-lakeshire', 'lakeshire state', lakeshireState.id),
  phraseAlias('a-eastmarch', 'eastmarch', eastmarchState.id),
  phraseAlias('a-ashford', 'ashford', ashford.id),
  phraseAlias('a-ashford-other', 'ashford', ashfordOther.id),
  phraseAlias('a-thornbury', 'thornbury', thornbury.id),
  phraseAlias('a-thornbury-other', 'thornbury', thornburyOther.id),
  phraseAlias('a-redcliff', 'redcliff', redcliff.id),
  phraseAlias('a-northfield', 'northfield', northfieldState.id),
  phraseAlias('a-dam', 'willowbank dam', willowbank.id),
  phraseAlias('a-port-aldin', 'port aldin', portAldinCity.id),
  phraseAlias('a-port-alden', 'port alden', portAldinCity.id),
  phraseAlias('a-havenford', 'havenford', havenfordCity.id),
];

const regions = [
  lakeshireState,
  eastmarchState,
  northfieldState,
  southportState,
  westhavenState,
  arcadiaCity,
  mirrorlake,
  lakeshireHarbour,
  harbourOther,
  ashford,
  ashfordOther,
  thornbury,
  thornburyOther,
  redcliff,
  willowbank,
  portAldinCity,
  havenfordCity,
];

function createIndexService(): LocationAliasIndexService {
  const snapshot = buildLocationAliasIndex(aliases, regions);
  return {
    getSnapshot: jest.fn(async () => snapshot),
    invalidate: jest.fn(),
  } as unknown as LocationAliasIndexService;
}

async function runPipeline(
  text: string,
  options: { defaultRegionId?: string | null } = {},
): Promise<{
  state: ProcessingState;
  signals: Signal[];
  threatEvents: ThreatEvent[];
}> {
  const index = createIndexService();
  const state = new ProcessingState({
    id: 'raw-1',
    text,
    sourceId: 'source-1',
  } as RawMessage);
  const normalized = normalizeMessageText(text);
  state.normalization.text = normalized.normalizedText;
  state.message.defaultRegionId = options.defaultRegionId ?? null;
  await new DeterministicExtractionNode().execute(state);
  await new LookupAliasesNode(index).execute(state);
  await new ResolveLocationNode(index).execute(state);
  await new LinkClaimsNode(DETERMINISTIC_FINALIZE_ON).execute(state);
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
  const threatEvents = openEventsFromSignals(saved);
  state.decision.threatEvents = threatEvents;
  return { state, signals: saved, threatEvents };
}

function openEventsFromSignals(signals: Signal[]): ThreatEvent[] {
  const events: ThreatEvent[] = [];
  for (const signal of signals) {
    if (signal.kind === SignalKind.INFO || !signal.threatType) {
      continue;
    }
    const communityId = signal.communityIds[0] ?? null;
    const stateId = signal.stateIds[0] ?? null;
    if (!communityId && !stateId) {
      continue;
    }
    const existing = events.find((event) => {
      if (event.threatType !== signal.threatType) {
        return false;
      }
      if (communityId) {
        return event.communityId === communityId;
      }
      return event.stateId === stateId && !event.communityId;
    });
    if (existing) {
      if (signal.movementDirection && !existing.movementDirection) {
        existing.movementDirection = signal.movementDirection;
      }
      continue;
    }
    events.push({
      id: `event-${events.length + 1}`,
      threatType: signal.threatType,
      communityId,
      stateId,
      movementDirection: signal.movementDirection ?? null,
    } as ThreatEvent);
  }
  return events;
}

function effectiveRegionTarget(location: {
  stateId: string | null;
  communityId: string | null;
}): string | null {
  return location.communityId ?? location.stateId;
}

function signalEffectiveTarget(signal: Signal): string | null {
  return signal.communityIds[0] ?? signal.stateIds[0] ?? null;
}

describe('real-message claim linking regression', () => {
  it('resolves tornadoes toward Lakeshire Harbour and ignores "from the south"', async () => {
    const { state, signals } = await runPipeline(
      'Tornadoes toward Lakeshire Harbour from the south.',
    );
    expect(state.extraction.deterministic?.threatType).toBe(
      ThreatType.STORM_TORNADO,
    );
    expect(
      state.extraction.locationMentions.some(
        (item) => item.normalizedPhrase === 'lakeshire harbour',
      ),
    ).toBe(true);
    expect(
      state.extraction.locationMentions.some(
        (item) => item.normalizedPhrase === 'south',
      ),
    ).toBe(false);
    expect(
      state.claims.hints.map((claim) => claim.location.communityId),
    ).toEqual([lakeshireHarbour.id]);
    expect(state.decision.resolutionMethod).toBe(
      ResolutionMethod.DETERMINISTIC,
    );
    expect(signals.map(signalEffectiveTarget)).toEqual([lakeshireHarbour.id]);
  });

  it('resolves one flash flood TARGET at Lakeshire Harbour from a course line with a state bracket', async () => {
    const { state, signals, threatEvents } = await runPipeline(
      'Flash flood toward Lakeshire Harbour (Lakeshire state) from the west',
    );
    expect(state.extraction.deterministic?.threatType).toBe(
      ThreatType.FLOOD_FLASH,
    );
    expect(state.claims.needLlm).toBe(false);
    expect(
      state.location.ambiguousHits.map((hit) => hit.normalizedPhrase),
    ).not.toContain('harbour');
    expect(
      state.extraction.locationMentions.some(
        (item) => item.normalizedPhrase === 'lakeshire harbour',
      ),
    ).toBe(true);
    expect(
      state.extraction.locationMentions.some(
        (item) => item.normalizedPhrase === 'harbour',
      ),
    ).toBe(false);
    expect(state.claims.hints).toHaveLength(1);
    expect(state.claims.hints[0]).toEqual(
      expect.objectContaining({
        threatType: ThreatType.FLOOD_FLASH,
        movementDirection: MovementDirection.EAST,
        location: expect.objectContaining({
          communityId: lakeshireHarbour.id,
          stateId: lakeshireState.id,
        }) as unknown,
        locationMention: expect.objectContaining({
          role: LocationMentionRole.TARGET,
        }) as unknown,
      }),
    );
    expect(state.decision.resolutionMethod).toBe(
      ResolutionMethod.DETERMINISTIC,
    );
    expect(signals.map(signalEffectiveTarget)).toEqual([lakeshireHarbour.id]);
    expect(threatEvents).toEqual([
      expect.objectContaining({
        threatType: ThreatType.FLOOD_FLASH,
        communityId: lakeshireHarbour.id,
        movementDirection: MovementDirection.EAST,
      }),
    ]);
  });

  it('uses Eastmarch as trusted STATE context for three communities', async () => {
    const { state, signals } = await runPipeline(
      'Eastmarch. Tornadoes near Ashford, Thornbury and Redcliff on a westward course.',
    );
    expect(state.extraction.deterministic?.threatType).toBe(
      ThreatType.STORM_TORNADO,
    );
    expect(state.claims.needLlm).toBe(false);
    const communityIds = state.claims.hints
      .map((claim) => claim.location.communityId)
      .sort();
    expect(communityIds).toEqual(
      [thornbury.id, ashford.id, redcliff.id].sort(),
    );
    expect(
      state.claims.hints.every(
        (claim) =>
          claim.location.stateId === eastmarchState.id &&
          claim.location.communityId !== null,
      ),
    ).toBe(true);
    expect(
      state.claims.hints.some(
        (claim) =>
          claim.location.stateId === eastmarchState.id &&
          claim.location.communityId === null,
      ),
    ).toBe(false);
    expect(signals.map(signalEffectiveTarget).sort()).toEqual(communityIds);
  });

  it('creates a state-level wildfire claim for Eastmarch', async () => {
    const { state, signals } = await runPipeline(
      'Grass fire spreading across the plains toward Eastmarch.',
    );
    expect(state.extraction.deterministic?.threatType).toBe(
      ThreatType.WILDFIRE,
    );
    expect(state.claims.hints).toHaveLength(1);
    expect(state.claims.hints[0]?.location).toEqual({
      stateId: eastmarchState.id,
      countryId: null,
      communityId: null,
      settlementId: null,
    });
    expect(state.decision.resolutionMethod).toBe(
      ResolutionMethod.DETERMINISTIC,
    );
    expect(signals.map(signalEffectiveTarget)).toEqual([eastmarchState.id]);
  });

  it('marks Northfield as TARGET and the Willowbank dam as VIA without a VIA event', async () => {
    const { state, signals } = await runPipeline(
      'Tornado through the Willowbank dam zone heading to Northfield',
    );
    expect(state.extraction.deterministic?.threatType).toBe(
      ThreatType.STORM_TORNADO,
    );
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'northfield',
      )?.role,
    ).toBe(LocationMentionRole.TARGET);
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'willowbank dam',
      )?.role,
    ).toBe(LocationMentionRole.VIA);
    expect(state.claims.hints).toHaveLength(1);
    expect(state.claims.hints[0]?.location).toEqual({
      stateId: northfieldState.id,
      countryId: null,
      communityId: null,
      settlementId: null,
    });
    expect(state.claims.hints[0]?.locationMention.role).toBe(
      LocationMentionRole.TARGET,
    );
    expect(state.decision.resolutionMethod).toBe(
      ResolutionMethod.DETERMINISTIC,
    );
    expect(signals.map(signalEffectiveTarget)).toEqual([northfieldState.id]);

    expect(
      signals.some((signal) => signal.communityIds.includes(willowbank.id)),
    ).toBe(false);
  });

  it('creates a TARGET signal only for Havenford in "from Port Aldin to Havenford"', async () => {
    const { state, signals } = await runPipeline(
      'High winds from Port Aldin to Havenford',
    );
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'port aldin',
      )?.role,
    ).toBe(LocationMentionRole.ORIGIN);
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'havenford',
      )?.role,
    ).toBe(LocationMentionRole.TARGET);
    expect(
      state.claims.hints.map((claim) => claim.location.communityId),
    ).toEqual([havenfordCity.id]);
    expect(signals.map(signalEffectiveTarget)).toEqual([havenfordCity.id]);
  });

  it('creates a TARGET signal only for Havenford in "out of Port Aldin toward Havenford"', async () => {
    const { state, signals } = await runPipeline(
      'High winds out of Port Aldin toward Havenford',
    );
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'port aldin',
      )?.role,
    ).toBe(LocationMentionRole.ORIGIN);
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'havenford',
      )?.role,
    ).toBe(LocationMentionRole.TARGET);
    expect(signals.map(signalEffectiveTarget)).toEqual([havenfordCity.id]);
  });

  it('creates a TARGET signal only for Havenford with a misspelled origin', async () => {
    const { state, signals } = await runPipeline(
      'High winds coming from Port Alden in the direction of Havenford',
    );
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'port alden',
      )?.role,
    ).toBe(LocationMentionRole.ORIGIN);
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'havenford',
      )?.role,
    ).toBe(LocationMentionRole.TARGET);
    expect(signals.map(signalEffectiveTarget)).toEqual([havenfordCity.id]);
  });

  it('creates a TARGET signal only for Northfield on "via ... heading to"', async () => {
    const { state, signals } = await runPipeline(
      'High winds via the Willowbank dam heading to Northfield',
    );
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'willowbank dam',
      )?.role,
    ).toBe(LocationMentionRole.VIA);
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'northfield',
      )?.role,
    ).toBe(LocationMentionRole.TARGET);
    expect(signals.map(signalEffectiveTarget)).toEqual([northfieldState.id]);

    expect(
      signals.some((signal) => signal.communityIds.includes(willowbank.id)),
    ).toBe(false);
  });

  it('does not create deterministic signals for an unknown two-location route', async () => {
    const { state, signals } = await runPipeline(
      'High winds tracking Port Aldin Havenford',
    );
    expect(state.claims.needLlm).toBe(true);
    expect(state.claims.hints).toHaveLength(0);
    expect(signals).toHaveLength(0);
    expect(
      state.extraction.locationMentions.every((item) => item.role == null),
    ).toBe(true);
  });

  it('marks a lone "via Port Aldin" as VIA without a Signal', async () => {
    const { state, signals } = await runPipeline('High winds via Port Aldin');
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'port aldin',
      ),
    ).toMatchObject({ role: LocationMentionRole.VIA });
    expect(state.claims.hints).toHaveLength(0);
    expect(signals).toHaveLength(0);
  });

  it('marks a lone "from Port Aldin" as ORIGIN without a Signal', async () => {
    const { state, signals } = await runPipeline('High winds from Port Aldin');
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'port aldin',
      ),
    ).toMatchObject({ role: LocationMentionRole.ORIGIN });
    expect(state.claims.hints).toHaveLength(0);
    expect(signals).toHaveLength(0);
  });

  it('keeps Arcadia City as TARGET after a VIA sentence', async () => {
    const { state, signals } = await runPipeline(
      'High winds via Port Aldin. Flood threat Arcadia City.',
    );
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'port aldin',
      )?.role,
    ).toBe(LocationMentionRole.VIA);
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'arcadia city',
      )?.role,
    ).toBe(LocationMentionRole.TARGET);
    expect(state.claims.hints.map((claim) => claim.location)).toEqual([
      {
        stateId: arcadiaCity.id,
        countryId: null,
        communityId: null,
        settlementId: null,
      },
    ]);
    expect(signals.map(signalEffectiveTarget)).toEqual([arcadiaCity.id]);

    expect(
      signals.some((signal) => signal.communityIds.includes(portAldinCity.id)),
    ).toBe(false);
  });

  it('keeps Arcadia City as TARGET after an ORIGIN sentence', async () => {
    const { state, signals } = await runPipeline(
      'High winds from Port Aldin. Flood threat Arcadia City.',
    );
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'port aldin',
      )?.role,
    ).toBe(LocationMentionRole.ORIGIN);
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'arcadia city',
      )?.role,
    ).toBe(LocationMentionRole.TARGET);
    expect(signals.map(signalEffectiveTarget)).toEqual([arcadiaCity.id]);
  });

  it('uses source defaultRegion only for the sentence without a TARGET', async () => {
    const { state, signals } = await runPipeline(
      'High winds via Port Aldin. Flood threat.',
      { defaultRegionId: lakeshireState.id },
    );
    expect(
      state.extraction.locationMentions.find(
        (item) => item.normalizedPhrase === 'port aldin',
      )?.role,
    ).toBe(LocationMentionRole.VIA);
    expect(state.claims.hints).toHaveLength(1);
    expect(state.claims.hints[0]?.location).toEqual({
      stateId: lakeshireState.id,
      countryId: null,
      communityId: null,
      settlementId: null,
    });
    expect(signals).toHaveLength(0);

    expect(
      signals.some((signal) => signal.communityIds.includes(portAldinCity.id)),
    ).toBe(false);
  });

  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
  ] as const)(
    'keeps Arcadia City as TARGET after a VIA line break (%s)',
    async (_label, lineBreak) => {
      const { state, signals } = await runPipeline(
        `High winds via Port Aldin${lineBreak}Flood threat Arcadia City.`,
      );
      expect(
        state.extraction.locationMentions.find(
          (item) => item.normalizedPhrase === 'port aldin',
        )?.role,
      ).toBe(LocationMentionRole.VIA);
      expect(
        state.extraction.locationMentions.find(
          (item) => item.normalizedPhrase === 'arcadia city',
        )?.role,
      ).toBe(LocationMentionRole.TARGET);
      expect(state.claims.hints.map((claim) => claim.location)).toEqual([
        {
          stateId: arcadiaCity.id,
          countryId: null,
          communityId: null,
          settlementId: null,
        },
      ]);
      expect(signals.map(signalEffectiveTarget)).toEqual([arcadiaCity.id]);

      expect(
        signals.some((signal) =>
          signal.communityIds.includes(portAldinCity.id),
        ),
      ).toBe(false);
    },
  );

  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
  ] as const)(
    'uses source defaultRegion only for the line without a TARGET (%s)',
    async (_label, lineBreak) => {
      const { state, signals } = await runPipeline(
        `High winds via Port Aldin${lineBreak}Flood threat.`,
        { defaultRegionId: lakeshireState.id },
      );
      expect(
        state.extraction.locationMentions.find(
          (item) => item.normalizedPhrase === 'port aldin',
        )?.role,
      ).toBe(LocationMentionRole.VIA);
      expect(state.claims.hints).toHaveLength(1);
      expect(state.claims.hints[0]?.location).toEqual({
        stateId: lakeshireState.id,
        countryId: null,
        communityId: null,
        settlementId: null,
      });
      expect(signals).toHaveLength(0);

      expect(
        signals.some((signal) =>
          signal.communityIds.includes(portAldinCity.id),
        ),
      ).toBe(false);
    },
  );
});

const TELEGRAM_LOCATION_THEN_THREAT = [
  '🌪 Mirrorlake (Lakeshire state)',
  'High winds expected. Take shelter!',
  '🌪 Arcadia City',
  'High winds expected.',
];

describe('real-message Telegram location-then-threat blocks', () => {
  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
  ] as const)(
    'creates two STORM_WIND TARGET signals for Mirrorlake and Arcadia City (%s)',
    async (_label, lineBreak) => {
      const { state, signals } = await runPipeline(
        TELEGRAM_LOCATION_THEN_THREAT.join(lineBreak),
      );
      expect(state.claims.needLlm).toBe(false);
      expect(state.claims.hints).toHaveLength(2);
      expect(state.claims.hints.map((claim) => claim.threatType)).toEqual([
        ThreatType.STORM_WIND,
        ThreatType.STORM_WIND,
      ]);
      expect(
        state.claims.hints.map((claim) => claim.locationMention.role),
      ).toEqual([LocationMentionRole.TARGET, LocationMentionRole.TARGET]);
      expect(state.claims.hints.map((claim) => claim.location)).toEqual([
        {
          stateId: lakeshireState.id,
          countryId: null,
          communityId: mirrorlake.id,
          settlementId: null,
        },
        {
          stateId: arcadiaCity.id,
          countryId: null,
          communityId: null,
          settlementId: null,
        },
      ]);
      expect(
        state.claims.hints.some(
          (claim) =>
            claim.location.stateId === lakeshireState.id &&
            claim.location.communityId === null,
        ),
      ).toBe(false);
      const claimTargets = state.claims.hints.map((claim) =>
        effectiveRegionTarget(claim.location),
      );
      expect(claimTargets).toEqual([mirrorlake.id, arcadiaCity.id]);
      expect(new Set(claimTargets).size).toBe(2);
      expect(signals.map(signalEffectiveTarget)).toEqual(claimTargets);
      const claimFingerprints = state.claims.hints.map((claim) =>
        claimFingerprint(claim),
      );
      expect(new Set(claimFingerprints).size).toBe(2);
    },
  );

  it('does not attach a location header across a blank line', async () => {
    const { state, signals } = await runPipeline(
      '🌪 Mirrorlake (Lakeshire state)\n\nHigh winds expected.',
    );
    expect(state.claims.needLlm).toBe(true);
    expect(state.claims.hints).toHaveLength(0);
    expect(signals).toHaveLength(0);
  });
});
