import {
  LocationMentionRole,
  MovementDirection,
  RegionType,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import type { LocationMentionOccurrence } from '../claims/location-mentions';
import type { IndexedLocationPhrase } from '../../geo/location-alias-index';
import type { Region } from '../../geo/entities/region.entity';
import { normalizeMessageText } from '../nodes/normalize-message.node';
import {
  loadMessageStructureContractSeeds,
  loadSourceMessageStructureContractSeeds,
} from '../../database/seed/message-structure-contract.loader';
import {
  canFinalizeDeterministically,
  matchAssignedContracts,
} from './trusted-input-contract';
import { ProcessingState } from '../state/processing-state';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { InputContractKind, SourceType } from '../../common/enums';
import type { AssignedStructureContract } from './structure-parse.types';

function region(
  id: string,
  type: RegionType,
  parentId: string | null = 'arcadia',
): Region {
  return { id, type, parentId, name: id } as Region;
}

function hit(
  id: string,
  type: RegionType,
  phrase: string,
  parent?: { stateId?: string; communityId?: string },
): IndexedLocationPhrase {
  const entity = region(id, type, parent?.stateId ?? 'arcadia');
  return {
    origin: 'REGION_NAME',
    alias: null,
    region: entity,
    community:
      type === RegionType.SETTLEMENT && parent?.communityId
        ? region(parent.communityId, RegionType.COMMUNITY, parent.stateId)
        : type === RegionType.COMMUNITY
          ? entity
          : null,
    state:
      type === RegionType.STATE
        ? entity
        : parent?.stateId
          ? region(parent.stateId, RegionType.STATE, 'arcadia')
          : null,
    country: region('arcadia', RegionType.COUNTRY, null),
    normalizedPhrase: phrase,
    firstToken: phrase.split(' ')[0],
  };
}

function mention(
  text: string,
  phrase: string,
  regionId: string,
  type: RegionType,
  parent?: { stateId?: string; communityId?: string },
): LocationMentionOccurrence {
  const start = text.indexOf(phrase);
  return {
    start,
    end: start + phrase.length,
    text: phrase,
    normalizedPhrase: phrase,
    resolvedHit: hit(regionId, type, phrase, parent),
    candidates: [hit(regionId, type, phrase, parent)],
  };
}

const SEEDS = loadMessageStructureContractSeeds();

function assignedFrom(seed: (typeof SEEDS)[number]): AssignedStructureContract {
  return {
    definitionId: `id-${seed.code}@${seed.version}`,
    code: seed.code,
    version: seed.version,
    parserKey: seed.parserKey,
    parserVersion: seed.parserVersion,
    outputSchemaVersion: seed.outputSchemaVersion,
    enabled: true,
    priority: seed.priority,
    fullMatchRequired: true,
    supportsMultipleClaims: seed.supportsMultipleClaims,
    supportsReplySemantics: false,
    config: seed.config,
    configHash: seed.configHash,
  };
}

const SPEC_CONTRACTS: AssignedStructureContract[] = [
  specContract('WIRE_HEADER_BODY_V2', 'header_body', 60, {
    headerTemplates: ['{TARGET} ({STATE_CONTEXT})', '{TARGET}'],
    bodyTemplates: [
      '{THREAT_PHRASE}. {SHELTER_PHRASE}!',
      '{THREAT_PHRASE} over the city! {SHELTER_PHRASE}!',
      '{ACTION_PHRASE}',
    ],
    shelterPhrases: ['take shelter now', 'take shelter', 'stay indoors'],
    threatPhrases: [
      threatPhrase('wildfire threat', ThreatType.WILDFIRE),
      threatPhrase('high wind threat', ThreatType.STORM_WIND),
      threatPhrase('power outage threat in outlying areas', ThreatType.OUTAGE),
      threatPhrase('tornado', ThreatType.STORM_TORNADO),
    ],
    actionPhrases: [
      threatPhrase(
        'high wind threat cleared',
        ThreatType.STORM_WIND,
        ThreatAction.END,
      ),
    ],
  }),
  specContract('WIRE_TRACK_LIST_V2', 'header_item_list', 50, {
    headerTemplates: ['{STATE_CONTEXT}:'],
    itemTemplates: ['{THREAT_PHRASE} near {TARGET} heading {DIRECTION}'],
    threatPhrases: [
      threatPhrase('tornado', ThreatType.STORM_TORNADO, ThreatAction.UPDATE),
    ],
    directionPhrases: [
      { phrases: ['north'], direction: MovementDirection.NORTH },
      { phrases: ['west'], direction: MovementDirection.WEST },
    ],
  }),
  specContract('WIRE_ROUTE_LIST_V2', 'route_list', 40, {
    lineTemplates: [
      '{THREAT_PHRASE} {DIRECTION} of {SPATIAL_REFERENCE}, heading to {TARGET}.',
      '{THREAT_PHRASE} {DIRECTION} of {SPATIAL_REFERENCE}, heading {DIRECTION}.',
      '{THREAT_PHRASE} on the border of {SPATIAL_REFERENCE} and {SPATIAL_REFERENCE}, heading {DIRECTION}.',
      '{THREAT_PHRASE} in central {SPATIAL_REFERENCE}, heading {DIRECTION}.',
    ],
    threatPhrases: [
      threatPhrase('tornadoes', ThreatType.STORM_TORNADO),
      threatPhrase('tornado', ThreatType.STORM_TORNADO),
    ],
    directionPhrases: [
      { phrases: ['north'], direction: MovementDirection.NORTH },
      { phrases: ['west'], direction: MovementDirection.WEST },
    ],
  }),
  specContract('WIRE_NAMED_STORM_V2', 'compact_target', 70, {
    templates: ['{THREAT_PHRASE} toward {TARGET}'],
    threatPhrases: [
      {
        ...threatPhrase('storm ada', ThreatType.STORM_LIGHTNING),
        mentionedModels: ['Storm Ada'],
      },
      threatPhrase('lightning', ThreatType.STORM_LIGHTNING),
    ],
  }),
];

/** Engines without a seeded contract are exercised through spec-local contracts. */
function specContract(
  code: string,
  parserKey: string,
  priority: number,
  config: Record<string, unknown>,
): AssignedStructureContract {
  return {
    definitionId: `id-${code}@2`,
    code,
    version: '2',
    parserKey,
    parserVersion: '1',
    outputSchemaVersion: '1',
    enabled: true,
    priority,
    fullMatchRequired: true,
    supportsMultipleClaims: parserKey !== 'header_body',
    supportsReplySemantics: false,
    config,
    configHash: `config-${code}`,
  };
}

function threatPhrase(
  phrase: string,
  threatType: ThreatType,
  action: ThreatAction = ThreatAction.START,
) {
  return { phrases: [phrase], kind: SignalKind.THREAT, threatType, action };
}

const ALL_ASSIGNED = [
  ...SEEDS.map((seed) => assignedFrom(seed)),
  ...SPEC_CONTRACTS,
];
/** The contract versions actually bound to the Arcadia emergency wire. */
const BOUND = loadSourceMessageStructureContractSeeds()
  .filter((binding) => binding.sourceExternalId === 'arcadia-emergency-wire')
  .map((binding) =>
    assignedFrom(
      SEEDS.find(
        (seed) =>
          seed.code === binding.contractCode &&
          seed.version === binding.contractVersion,
      )!,
    ),
  );

function run(
  raw: string,
  mentions: LocationMentionOccurrence[],
  assigned: AssignedStructureContract[] = ALL_ASSIGNED,
) {
  const normalized = normalizeMessageText(raw);
  const shifted = mentions.map((item) => ({
    ...item,
    start: normalized.normalizedText.indexOf(item.normalizedPhrase),
    end:
      normalized.normalizedText.indexOf(item.normalizedPhrase) +
      item.normalizedPhrase.length,
    text: item.normalizedPhrase,
  }));
  const state = new ProcessingState({
    id: 'raw-1',
    text: raw,
    rawPayload: { contractId: 'forged' },
  } as RawMessage);
  state.normalization.text = normalized.normalizedText;
  state.extraction.locationMentions = shifted;
  state.message.sourceIsOfficial = true;
  state.message.sourceType = SourceType.TELEGRAM;
  matchAssignedContracts({ state, assigned });
  return { state, text: normalized.normalizedText };
}

const HEADER_WILDFIRE = `Goldmere (Northfield)
Wildfire threat. Take shelter now!`;
const HEADER_WIND = `Kingsley (Westhaven)
High wind threat. Take shelter!`;
const HEADER_OUTAGE = `Northfield
Power outage threat in outlying areas. Take shelter!`;
const CITY = `Port Aldin
Tornado over the city! Stay indoors!`;
const NORTHFIELD_HEADER = `Northfield:
Tornado near Goldmere heading north;
Tornado near Hayfield heading west`;
const ROUTE = `Tornado west of Highcrag, heading to Lakeshire.
Tornadoes north of Oakridge, heading west.
Tornado on the border of Southport and Westhaven, heading north.
Tornado in central Havenford, heading west.`;
const WIRE_HEADER_LIST = `STATUS | Lakeshire
- Willowbank: high wind warning. Stay indoors
- Reedmoor: high wind warning`;

describe('data-driven wire contracts', () => {
  it('exposes only generic engines', () => {
    expect(
      [...new Set(ALL_ASSIGNED.map((item) => item.parserKey))].sort(),
    ).toEqual([
      'compact_target',
      'header_body',
      'header_item_list',
      'official_alert_relay',
      'route_list',
    ]);
    expect(
      SEEDS.filter((item) => item.version === '1').every(
        (item) => item.parserKey,
      ),
    ).toBe(true);
  });

  it('parses wildfire, wind, tornado and outage examples', () => {
    const wildfire = run(HEADER_WILDFIRE, [
      mention(
        normalizeMessageText(HEADER_WILDFIRE).normalizedText,
        'goldmere',
        'goldmere',
        RegionType.SETTLEMENT,
        { stateId: 'northfield' },
      ),
      mention(
        normalizeMessageText(HEADER_WILDFIRE).normalizedText,
        'northfield',
        'northfield',
        RegionType.STATE,
      ),
    ]);
    expect(wildfire.state.contract.claims[0]?.threatType).toBe(
      ThreatType.WILDFIRE,
    );
    const wind = run(HEADER_WIND, [
      mention(
        normalizeMessageText(HEADER_WIND).normalizedText,
        'kingsley',
        'kingsley',
        RegionType.SETTLEMENT,
        { stateId: 'westhaven' },
      ),
      mention(
        normalizeMessageText(HEADER_WIND).normalizedText,
        'westhaven',
        'westhaven',
        RegionType.STATE,
      ),
    ]);
    expect(wind.state.contract.claims[0]?.threatType).toBe(
      ThreatType.STORM_WIND,
    );
    const tornado = run(CITY, [
      mention(
        normalizeMessageText(CITY).normalizedText,
        'port aldin',
        'port-aldin',
        RegionType.COMMUNITY,
        { stateId: 'southport' },
      ),
    ]);
    expect(tornado.state.contract.claims[0]?.threatType).toBe(
      ThreatType.STORM_TORNADO,
    );
    const outage = run(HEADER_OUTAGE, [
      mention(
        normalizeMessageText(HEADER_OUTAGE).normalizedText,
        'northfield',
        'northfield',
        RegionType.STATE,
      ),
    ]);
    expect(outage.state.contract.claims[0]?.threatType).toBe(ThreatType.OUTAGE);
  });

  it('parses compact flood, lightning, hail, road, hazmat, radiation and public safety statuses', () => {
    const cases: Array<[string, string, ThreatType]> = [
      [
        'ALERT | Northfield | FLOOD_FLASH | ACTIVE',
        'northfield',
        ThreatType.FLOOD_FLASH,
      ],
      [
        'ALERT | Lakeshire | FLOOD_COASTAL | ACTIVE',
        'lakeshire',
        ThreatType.FLOOD_COASTAL,
      ],
      [
        'ALERT | Southport | FLOOD_RIVER | ACTIVE',
        'southport',
        ThreatType.FLOOD_RIVER,
      ],
      [
        'ALERT | Westhaven | FLOOD_SURGE | ACTIVE',
        'westhaven',
        ThreatType.FLOOD_SURGE,
      ],
      ['ALERT | Highmoor | FLOOD | ACTIVE', 'highmoor', ThreatType.FLOOD],
      [
        'ALERT | Eastmarch | STORM_LIGHTNING | ACTIVE',
        'eastmarch',
        ThreatType.STORM_LIGHTNING,
      ],
      [
        'ALERT | Northfield | STORM_HAIL | ACTIVE',
        'northfield',
        ThreatType.STORM_HAIL,
      ],
      [
        'ALERT | Eastmarch | ROAD_INCIDENT | ACTIVE',
        'eastmarch',
        ThreatType.ROAD_INCIDENT,
      ],
      ['ALERT | Southport | HAZMAT | ACTIVE', 'southport', ThreatType.HAZMAT],
      [
        'ALERT | Lakeshire | RADIATION | ACTIVE',
        'lakeshire',
        ThreatType.RADIATION,
      ],
      [
        'ALERT | Arcadia City | PUBLIC_SAFETY | ACTIVE',
        'arcadia city',
        ThreatType.PUBLIC_SAFETY,
      ],
      [
        'ALERT | Eastmarch | WILDFIRE | ACTIVE',
        'eastmarch',
        ThreatType.WILDFIRE,
      ],
    ];
    for (const [raw, place, type] of cases) {
      const text = normalizeMessageText(raw).normalizedText;
      const result = run(raw, [
        mention(text, place, `id-${place}`, RegionType.STATE),
      ]);
      expect(result.state.contract.matched).toBe(true);
      expect(result.state.contract.claims[0]?.threatType).toBe(type);
      expect(result.state.contract.claims[0]?.action).toBe(ThreatAction.START);
    }
  });

  it('parses typed END', () => {
    const raw = `Northfield
High wind threat cleared`;
    const text = normalizeMessageText(raw).normalizedText;
    const result = run(raw, [
      mention(text, 'northfield', 'northfield', RegionType.STATE),
    ]);
    expect(result.state.contract.claims[0]?.action).toBe(ThreatAction.END);
    expect(result.state.contract.claims[0]?.threatType).toBe(
      ThreatType.STORM_WIND,
    );
  });

  it('builds two Northfield UPDATE claims with per-item directions', () => {
    const text = normalizeMessageText(NORTHFIELD_HEADER).normalizedText;
    const result = run(NORTHFIELD_HEADER, [
      mention(text, 'northfield', 'northfield', RegionType.STATE),
      mention(text, 'goldmere', 'goldmere', RegionType.SETTLEMENT, {
        stateId: 'northfield',
      }),
      mention(text, 'hayfield', 'hayfield', RegionType.SETTLEMENT, {
        stateId: 'northfield',
      }),
    ]);
    expect(result.state.contract.claims).toHaveLength(2);
    expect(
      result.state.contract.claims.map((claim) => claim.location.settlementId),
    ).toEqual(['goldmere', 'hayfield']);
    expect(result.state.contract.claims[0]?.movementDirection).toBe(
      MovementDirection.NORTH,
    );
    expect(result.state.contract.claims[1]?.movementDirection).toBe(
      MovementDirection.WEST,
    );
    expect(result.state.contract.claims[0]?.action).toBe(ThreatAction.UPDATE);
  });

  it('matches a route list but does not finalize without destination TARGETs', () => {
    const text = normalizeMessageText(ROUTE).normalizedText;
    const result = run(ROUTE, [
      mention(text, 'highcrag', 'highcrag', RegionType.COMMUNITY, {
        stateId: 'highmoor',
      }),
      mention(text, 'lakeshire', 'lakeshire', RegionType.STATE),
      mention(text, 'oakridge', 'oakridge', RegionType.COMMUNITY, {
        stateId: 'eastmarch',
      }),
      mention(text, 'southport', 'southport', RegionType.STATE),
      mention(text, 'westhaven', 'westhaven', RegionType.STATE),
      mention(text, 'havenford', 'havenford', RegionType.COMMUNITY, {
        stateId: 'westhaven',
      }),
    ]);
    expect(result.state.contract.matched).toBe(true);
    expect(result.state.contract.validated).toBe(false);
    expect(result.state.contract.claims).toEqual([]);
    expect(
      result.state.contract.structureHints?.locations.some(
        (item) => item.role === String(LocationMentionRole.TARGET),
      ),
    ).toBe(true);
    expect(
      result.state.contract.structureHints?.locations.some(
        (item) => item.role === 'SPATIAL_REFERENCE',
      ),
    ).toBe(true);
  });

  it('sends situation summary and ads to unmatched RAG path', () => {
    expect(
      run(
        'Over the past day crews cleared 12 fallen trees. Damage is being assessed.',
        [],
      ).state.contract.matched,
    ).toBe(false);
    expect(
      run('50% off delivery in Port Aldin', []).state.contract.matched,
    ).toBe(false);
  });

  it('rejects unknown suffixes of length 1/2/3+', () => {
    const base = 'ALERT | Eastmarch | WILDFIRE | ACTIVE';
    for (const suffix of ['x', 'xy', 'xyz']) {
      const raw = `${base} ${suffix}`;
      const text = normalizeMessageText(raw).normalizedText;
      const result = run(raw, [
        mention(text, 'eastmarch', 'eastmarch', RegionType.STATE),
      ]);
      expect(result.state.contract.validated).toBe(false);
    }
  });

  it('does not match without assigned contracts', () => {
    const text = normalizeMessageText(
      'ALERT | Eastmarch | WILDFIRE | ACTIVE',
    ).normalizedText;
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'ALERT | Eastmarch | WILDFIRE | ACTIVE',
    } as RawMessage);
    state.normalization.text = text;
    state.extraction.locationMentions = [
      mention(text, 'eastmarch', 'eastmarch', RegionType.STATE),
    ];
    matchAssignedContracts({ state, assigned: [] });
    expect(state.contract.matched).toBe(false);
    expect(state.decision.deterministicFinalizationReason).toBe(
      'no_assigned_contracts',
    );
  });

  it('ignores rawPayload contractId', () => {
    const text = normalizeMessageText(
      'ALERT | Eastmarch | WILDFIRE | ACTIVE',
    ).normalizedText;
    const result = run('ALERT | Eastmarch | WILDFIRE | ACTIVE', [
      mention(text, 'eastmarch', 'eastmarch', RegionType.STATE),
    ]);
    expect(result.state.contract.parserDiagnostics).toContain(
      'ignored_client_contract_fields',
    );
    expect(result.state.contract.kind).toBe(
      InputContractKind.TRUSTED_STRUCTURED,
    );
  });

  it('records named storm models only for the matched phrase', () => {
    const raw = 'Storm Ada toward Northfield';
    const text = normalizeMessageText(raw).normalizedText;
    const result = run(raw, [
      mention(text, 'northfield', 'northfield', RegionType.STATE),
    ]);
    expect(result.state.contract.claims[0]?.mentionedModels).toEqual([
      'Storm Ada',
    ]);
  });

  it('does not finalize unofficial sources even with assigned contracts', () => {
    const raw = 'ALERT | Eastmarch | WILDFIRE | ACTIVE';
    const text = normalizeMessageText(raw).normalizedText;
    const { state } = run(raw, [
      mention(text, 'eastmarch', 'eastmarch', RegionType.STATE),
    ]);
    state.message.sourceIsOfficial = false;
    expect(canFinalizeDeterministically(state)).toBe(false);
  });

  it('cancels header-item finalization when one item is bad', () => {
    const raw = `Northfield:
Tornado near Goldmere heading north;
unclear line xyz`;
    const text = normalizeMessageText(raw).normalizedText;
    const result = run(raw, [
      mention(text, 'northfield', 'northfield', RegionType.STATE),
      mention(text, 'goldmere', 'goldmere', RegionType.SETTLEMENT, {
        stateId: 'northfield',
      }),
    ]);
    expect(result.state.contract.matched).toBe(true);
    expect(result.state.contract.validated).toBe(false);
    expect(result.state.contract.claims).toEqual([]);
  });

  it('finalizes real emoji-prefixed wire lines', () => {
    const wind = `🌪 Kingsley (Westhaven)
High wind threat. Take shelter!`;
    const outage = `💡 Northfield
Power outage threat in outlying areas. Take shelter!`;
    const city = `⚠ Port Aldin
🌪 Tornado over the city! Stay indoors!`;
    const northfieldHeader = `🗺 Northfield:
🌪 Tornado near Goldmere heading north;
🌪 Tornado near Hayfield heading west`;
    const compact = '🔥ALERT | Eastmarch | WILDFIRE | ACTIVE.';
    const windText = normalizeMessageText(wind).normalizedText;
    expect(windText).toContain('🌪');
    expect(windText.indexOf('kingsley')).toBeGreaterThan(1);
    const windResult = run(wind, [
      mention(windText, 'kingsley', 'kingsley', RegionType.SETTLEMENT, {
        stateId: 'westhaven',
      }),
      mention(windText, 'westhaven', 'westhaven', RegionType.STATE),
    ]);
    expect(windResult.state.contract.validated).toBe(true);
    expect(windResult.state.contract.claims[0]?.threatType).toBe(
      ThreatType.STORM_WIND,
    );
    const outageText = normalizeMessageText(outage).normalizedText;
    const outageResult = run(outage, [
      mention(outageText, 'northfield', 'northfield', RegionType.STATE),
    ]);
    expect(outageResult.state.contract.claims[0]?.threatType).toBe(
      ThreatType.OUTAGE,
    );
    const cityText = normalizeMessageText(city).normalizedText;
    const cityResult = run(city, [
      mention(cityText, 'port aldin', 'port-aldin', RegionType.COMMUNITY, {
        stateId: 'southport',
      }),
    ]);
    expect(cityResult.state.contract.claims[0]?.threatType).toBe(
      ThreatType.STORM_TORNADO,
    );
    const northfieldHeaderText =
      normalizeMessageText(northfieldHeader).normalizedText;
    const northfieldHeaderResult = run(northfieldHeader, [
      mention(
        northfieldHeaderText,
        'northfield',
        'northfield',
        RegionType.STATE,
      ),
      mention(
        northfieldHeaderText,
        'goldmere',
        'goldmere',
        RegionType.SETTLEMENT,
        { stateId: 'northfield' },
      ),
      mention(
        northfieldHeaderText,
        'hayfield',
        'hayfield',
        RegionType.SETTLEMENT,
        { stateId: 'northfield' },
      ),
    ]);
    expect(northfieldHeaderResult.state.contract.claims).toHaveLength(2);
    const compactText = normalizeMessageText(compact).normalizedText;
    const compactResult = run(compact, [
      mention(compactText, 'eastmarch', 'eastmarch', RegionType.STATE),
    ]);
    expect(compactResult.state.contract.validated).toBe(true);
    expect(compactResult.state.contract.claims[0]?.threatType).toBe(
      ThreatType.WILDFIRE,
    );
    const suffixed = `${compact} xyz`;
    const suffixedText = normalizeMessageText(suffixed).normalizedText;
    const suffixedResult = run(suffixed, [
      mention(suffixedText, 'eastmarch', 'eastmarch', RegionType.STATE),
    ]);
    expect(suffixedResult.state.contract.validated).toBe(false);
    const weather = 'Port Aldin, it is sunny and warm outside right now ☀';
    expect(run(weather, []).state.contract.matched).toBe(false);
    expect(run(weather, []).state.contract.claims).toEqual([]);
  });
});

describe('Arcadia emergency wire official alert relays', () => {
  function relay(raw: string, places: string[]) {
    const text = normalizeMessageText(raw).normalizedText;
    let from = 0;
    const mentions = places.map((phrase) => {
      const start = text.indexOf(phrase, from);
      from = start + phrase.length;
      return {
        ...mention(text, phrase, `id-${phrase}`, RegionType.DISTRICT, {
          stateId: 'st',
        }),
        start,
        end: start + phrase.length,
      };
    });
    return run(raw, mentions, BOUND);
  }

  it('binds the relay contract and the hazard contracts without the official alert status', () => {
    expect(BOUND.map((item) => `${item.code}@${item.version}`).sort()).toEqual([
      'WIRE_HEADER_LIST_V1@1',
      'WIRE_OFFICIAL_RELAY_V1@1',
      'WIRE_STATUS_V1@1',
    ]);
    for (const item of BOUND.filter(
      (contract) => contract.parserKey !== 'official_alert_relay',
    )) {
      expect(JSON.stringify(item.config)).not.toContain(
        '"official alert in effect"',
      );
    }
  });

  it.each([
    [
      'Harbour District (Lakeshire state)\nYellow level alert. Stay indoors!',
      ['harbour district'],
    ],
    [
      '🔴 Riverton (Northfield state)\nRed level alert. Stay indoors!',
      ['riverton'],
    ],
    ['🟡 Arcadia City\nYellow level alert. Stay indoors!', ['arcadia city']],
    [
      '🟢 Coldwater (Northfield state)\nOfficial alert lifted. Follow official instructions!',
      ['coldwater'],
    ],
    [
      '🟡 Riverton (Northfield state)\nRed alert lifted, yellow alert still in effect. Stay indoors!',
      ['riverton'],
    ],
    [
      '🟡 Yellow level alert\n• Frostvale District (Northfield state)\n• Birchwood District (Northfield state)',
      ['frostvale district', 'birchwood district'],
    ],
    [
      '🔴 Red level alert\n• Havenford District (Westhaven state)',
      ['havenford district'],
    ],
    [
      '🟢 Official alert lifted\n• Harbour District (Lakeshire state)',
      ['harbour district'],
    ],
    [
      '🟡 Yellow level alert\n• Highcrag District (Highmoor state)\n\n🟢 Official alert lifted\n• Heatherton District (Highmoor state)',
      ['highcrag district', 'heatherton district'],
    ],
    [
      '🟡 Red alert lifted\n• Northgate District (Northfield state)\n\n🟢 Official alert lifted\n• Birchwood District (Northfield state)',
      ['northgate district', 'birchwood district'],
    ],
    ['🔴 Port Aldin\nOfficial alert in effect. Stay indoors!', ['port aldin']],
  ])('finalizes %j as an official alert relay', (raw, places) => {
    const { state } = relay(raw, places);

    expect(state.contract.id).toBe('WIRE_OFFICIAL_RELAY_V1');
    expect(state.contract.validated).toBe(true);
    expect(state.contract.claims).toEqual([]);
    expect(state.decision.deterministicFinalizationReason).toBe(
      'official_alert_relay',
    );
    expect(canFinalizeDeterministically(state)).toBe(true);
  });

  it('keeps the channel hazards on their contracts', () => {
    const text = normalizeMessageText(WIRE_HEADER_LIST).normalizedText;
    const { state } = run(
      WIRE_HEADER_LIST,
      [
        mention(text, 'lakeshire', 'lakeshire', RegionType.STATE),
        mention(text, 'willowbank', 'willowbank', RegionType.COMMUNITY, {
          stateId: 'lakeshire',
        }),
        mention(text, 'reedmoor', 'reedmoor', RegionType.COMMUNITY, {
          stateId: 'lakeshire',
        }),
      ],
      BOUND,
    );

    expect(state.contract.id).toBe('WIRE_HEADER_LIST_V1');
    expect(state.contract.claims[0]?.threatType).toBe(ThreatType.STORM_WIND);
  });
});
