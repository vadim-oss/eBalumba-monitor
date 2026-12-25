import {
  SeedOrigin,
  InfoHorizon,
  MovementDirection,
  RegionType,
  SignalKind,
  ThreatAction,
  ThreatDetectionMatchType,
  ThreatScope,
  ThreatType,
} from '../../common/enums';
import { extractThreatMentions } from '../dictionaries/threat-keywords';
import { findPhraseSpans } from '../../geo/location-alias-phrase';
import { IndexedLocationPhrase } from '../../geo/location-alias-index';
import { compileThreatDetectionSnapshot } from '../../threat/detection/threat-detection-rule-compiler';
import { loadThreatDetectionRuleSeeds } from '../../threat/detection/threat-detection-rule.loader';
import { normalizeMessageText } from '../nodes/normalize-message.node';
import { linkClaimsDeterministically } from './link-claims';
import { LocationMentionOccurrence } from './location-mentions';
import { assignLocationMentionRoles } from './location-mention-roles';

function hit(
  id: string,
  phrase: string,
  parentId = 'state-southport',
  center: [number, number] | null = null,
): IndexedLocationPhrase {
  const point = center ? { type: 'Point' as const, coordinates: center } : null;
  return {
    origin: 'ALIAS',
    alias: { id: `alias-${id}`, phrase },
    region: {
      id,
      type: RegionType.COMMUNITY,
      name: phrase,
      parentId,
      code: null,
      districtName: null,
      center: point,
    },
    community: {
      id,
      type: RegionType.COMMUNITY,
      parentId,
      center: point,
    },
    state: {
      id: parentId,
      type: RegionType.STATE,
      name: 'Southport',
    },
    normalizedPhrase: phrase,
    firstToken: phrase.split(' ')[0],
  } as never;
}

function haystackOf(text: string): string {
  return normalizeMessageText(text).normalizedText;
}

function mentionsFor(
  text: string,
  phrases: Record<string, IndexedLocationPhrase>,
): LocationMentionOccurrence[] {
  const haystack = haystackOf(text);
  const mentions: LocationMentionOccurrence[] = [];
  for (const [phrase, resolvedHit] of Object.entries(phrases)) {
    for (const span of findPhraseSpans(haystack, phrase)) {
      mentions.push({
        start: span.start,
        end: span.end,
        text: haystack.slice(span.start, span.end),
        normalizedPhrase: phrase,
        resolvedHit,
        candidates: [resolvedHit],
      });
    }
  }
  // Roles as the alias step assigns them before claims are linked.
  return assignLocationMentionRoles(haystack, mentions);
}

function link(text: string, phrases: Record<string, IndexedLocationPhrase>) {
  const haystack = haystackOf(text);
  return linkClaimsDeterministically({
    text: haystack,
    threatMentions: extractThreatMentions(haystack),
    locationMentions: mentionsFor(text, phrases),
    defaultLocation: null,
    usedDefaultRegion: false,
  });
}

const portAldin = hit('community-port-aldin', 'port aldin');
const bayside = hit('community-bayside', 'bayside');

function lakeshireState(phrase: string): IndexedLocationPhrase {
  return {
    ...hit('state-lakeshire', phrase, 'state-lakeshire'),
    region: {
      id: 'state-lakeshire',
      type: RegionType.STATE,
      name: 'Lakeshire',
      parentId: null,
      code: null,
      districtName: null,
    },
    community: null,
    state: {
      id: 'state-lakeshire',
      type: RegionType.STATE,
      name: 'Lakeshire',
    },
  } as IndexedLocationPhrase;
}

const arcadiaLocation = {
  countryId: 'country-arcadia',
  stateId: null,
  communityId: null,
  settlementId: null,
};

const southportStateLocation = {
  countryId: 'country-arcadia',
  stateId: 'state-southport',
  communityId: null,
  settlementId: null,
};

function arcadia(phrase: string): IndexedLocationPhrase {
  return {
    origin: 'ALIAS',
    alias: { id: 'alias-arcadia', phrase },
    region: {
      id: 'country-arcadia',
      type: RegionType.COUNTRY,
      name: 'Arcadia',
      parentId: null,
      code: 'ARCADIA',
      districtName: null,
      center: null,
    },
    community: null,
    state: null,
    country: {
      id: 'country-arcadia',
      type: RegionType.COUNTRY,
      name: 'Arcadia',
    },
    normalizedPhrase: phrase,
    firstToken: phrase.split(' ')[0],
  } as IndexedLocationPhrase;
}

/** Seed rules plus a named sensor whose alarm is nationwide, typed INFO. */
const namedSensorSnapshot = compileThreatDetectionSnapshot([
  ...loadThreatDetectionRuleSeeds(),
  {
    expression: 'buoy b-12 alarm',
    matchType: ThreatDetectionMatchType.EXACT,
    kind: SignalKind.INFO,
    threatType: ThreatType.FLOOD_COASTAL,
    action: ThreatAction.UNKNOWN,
    infoHorizon: InfoHorizon.SHORT_LIVED,
    scopeHint: ThreatScope.COUNTRY,
    mentionedModels: ['Buoy B-12'],
    priority: 0,
    specificity: 6,
    source: SeedOrigin.SEED,
  },
]);

function linkWithCountry(
  text: string,
  phrases: Record<string, IndexedLocationPhrase> = {},
) {
  const haystack = haystackOf(text);
  return linkClaimsDeterministically({
    text: haystack,
    threatMentions: extractThreatMentions(haystack, namedSensorSnapshot),
    locationMentions: mentionsFor(text, phrases),
    defaultLocation: null,
    countryLocation: arcadiaLocation,
    usedDefaultRegion: false,
  });
}

describe('linkClaimsDeterministically', () => {
  it('expands one threat across two locations', () => {
    const result = link('High winds toward Port Aldin and Bayside', {
      'port aldin': portAldin,
      bayside,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toHaveLength(2);
    expect(result.claims.map((claim) => claim.threatType)).toEqual([
      ThreatType.STORM_WIND,
      ThreatType.STORM_WIND,
    ]);
    expect(result.claims.map((claim) => claim.location.communityId)).toEqual([
      'community-port-aldin',
      'community-bayside',
    ]);
  });

  it('expands two threats across one location', () => {
    const result = link('High winds and flooding toward Port Aldin', {
      'port aldin': portAldin,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toHaveLength(2);
    expect(result.claims.map((claim) => claim.threatType).sort()).toEqual([
      ThreatType.FLOOD,
      ThreatType.STORM_WIND,
    ]);
    expect(
      result.claims.every(
        (claim) => claim.location.communityId === 'community-port-aldin',
      ),
    ).toBe(true);
  });

  it('keeps explicit threat-location pairs', () => {
    const result = link(
      'High winds toward Port Aldin, flooding toward Bayside',
      {
        'port aldin': portAldin,
        bayside,
      },
    );
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toEqual([
      expect.objectContaining({
        threatType: ThreatType.STORM_WIND,
        location: expect.objectContaining({
          communityId: 'community-port-aldin',
        }) as unknown,
      }),
      expect.objectContaining({
        threatType: ThreatType.FLOOD,
        location: expect.objectContaining({
          communityId: 'community-bayside',
        }) as unknown,
      }),
    ]);
  });

  it('keeps START and END in the same message', () => {
    const result = link(
      'High winds cleared in Port Aldin, flooding near Bayside',
      {
        'port aldin': portAldin,
        bayside,
      },
    );
    expect(result.claims).toEqual([
      expect.objectContaining({
        action: ThreatAction.END,
        threatType: ThreatType.STORM_WIND,
        location: expect.objectContaining({
          communityId: 'community-port-aldin',
        }) as unknown,
      }),
      expect.objectContaining({
        action: ThreatAction.START,
        threatType: ThreatType.FLOOD,
        location: expect.objectContaining({
          communityId: 'community-bayside',
        }) as unknown,
      }),
    ]);
  });

  it('keeps INFO and THREAT in the same message', () => {
    const result = link(
      'Monitoring crews deployed in Port Aldin, high winds toward Bayside',
      {
        'port aldin': portAldin,
        bayside,
      },
    );
    expect(result.claims).toEqual([
      expect.objectContaining({
        kind: SignalKind.INFO,
        threatType: null,
        location: expect.objectContaining({
          communityId: 'community-port-aldin',
        }) as unknown,
      }),
      expect.objectContaining({
        kind: SignalKind.THREAT,
        threatType: ThreatType.STORM_WIND,
        location: expect.objectContaining({
          communityId: 'community-bayside',
        }) as unknown,
      }),
    ]);
  });

  it('does not create a cartesian product for ambiguous many-to-many text', () => {
    const result = link('High winds and floods toward Port Aldin and Bayside', {
      'port aldin': portAldin,
      bayside,
    });
    expect(result.needsLlm).toBe(true);
    expect(result.claims).toHaveLength(0);
    expect(result.reason).toBe('ambiguous_many_to_many');
  });

  it('creates one flash flood claim for a compound flood phrase', () => {
    const result = link('Flash flooding, floodwaters toward Port Aldin', {
      'port aldin': portAldin,
    });
    expect(result.claims).toEqual([
      expect.objectContaining({
        threatType: ThreatType.FLOOD_FLASH,
        location: expect.objectContaining({
          communityId: 'community-port-aldin',
        }) as unknown,
      }),
    ]);
  });

  it('creates one river flood claim for a compound flood phrase', () => {
    const result = link('River flooding, floodwaters toward Port Aldin', {
      'port aldin': portAldin,
    });
    expect(result.claims.map((claim) => claim.threatType)).toEqual([
      ThreatType.FLOOD_RIVER,
    ]);
  });

  it('creates one coastal flood claim for "flooding: coastal flood"', () => {
    const result = link('Flooding: coastal flood toward Port Aldin', {
      'port aldin': portAldin,
    });
    expect(result.claims.map((claim) => claim.threatType)).toEqual([
      ThreatType.FLOOD_COASTAL,
    ]);
  });

  it('creates one tornado claim', () => {
    const result = link('Severe weather: tornado toward Port Aldin', {
      'port aldin': portAldin,
    });
    expect(result.claims.map((claim) => claim.threatType)).toEqual([
      ThreatType.STORM_TORNADO,
    ]);
  });

  it('creates TARGET claims only for through/towards phrasing', () => {
    const willowbank = hit(
      'community-willowbank',
      'willowbank',
      'state-lakeshire',
    );
    const northfield = {
      ...hit('state-northfield', 'northfield', 'state-northfield'),
      region: {
        id: 'state-northfield',
        type: RegionType.STATE,
        name: 'Northfield',
        parentId: null,
        code: null,
        districtName: null,
      },
      community: null,
      state: {
        id: 'state-northfield',
        type: RegionType.STATE,
        name: 'Northfield',
      },
    } as never;
    const result = link('tornado through willowbank heading to northfield', {
      willowbank,
      northfield,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toHaveLength(1);
    expect(result.claims[0]?.location.stateId).toBe('state-northfield');
    expect(result.claims[0]?.location.communityId).toBeNull();
  });

  it('creates a TARGET claim only for Havenford in from-to phrasing', () => {
    const havenford = hit(
      'community-havenford',
      'havenford',
      'state-westhaven',
    );
    const result = link('High winds from Port Aldin to Havenford', {
      'port aldin': portAldin,
      havenford,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims.map((claim) => claim.location.communityId)).toEqual([
      'community-havenford',
    ]);
  });

  it('sends an unknown two-location route to the LLM without claims', () => {
    const havenford = hit(
      'community-havenford',
      'havenford',
      'state-westhaven',
    );
    const result = link('High winds tracking Port Aldin Havenford', {
      'port aldin': hit('community-port-aldin', 'port aldin'),
      havenford,
    });
    expect(result.needsLlm).toBe(true);
    expect(result.claims).toHaveLength(0);
    expect(result.reason).toBe('uncertain_location_roles');
  });

  it('does not create a Signal-ready claim for a lone VIA location', () => {
    const result = link('High winds via Port Aldin', {
      'port aldin': portAldin,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toHaveLength(0);
  });

  it('does not create a Signal-ready claim for a lone ORIGIN location', () => {
    const result = link('High winds from Port Aldin', {
      'port aldin': portAldin,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toHaveLength(0);
  });

  it('creates a Midtown TARGET claim after a VIA sentence', () => {
    const midtown = hit('community-midtown', 'midtown', 'state-arcadia-city');
    const result = link('High winds via Port Aldin. Flood threat Midtown.', {
      'port aldin': portAldin,
      midtown,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims.map((claim) => claim.location.communityId)).toEqual([
      'community-midtown',
    ]);
  });

  it('creates a Midtown TARGET claim after a VIA line break', () => {
    const midtown = hit('community-midtown', 'midtown', 'state-arcadia-city');
    const result = link('High winds via Port Aldin\nFlood threat Midtown.', {
      'port aldin': portAldin,
      midtown,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims.map((claim) => claim.location.communityId)).toEqual([
      'community-midtown',
    ]);
  });

  it('uses defaultRegion only for the sentence without a TARGET', () => {
    const haystack = haystackOf('High winds via Port Aldin. Flood threat.');
    const result = linkClaimsDeterministically({
      text: haystack,
      threatMentions: extractThreatMentions(haystack),
      locationMentions: mentionsFor(
        'High winds via Port Aldin. Flood threat.',
        {
          'port aldin': portAldin,
        },
      ),
      defaultLocation: {
        countryId: null,
        stateId: 'state-lakeshire',
        communityId: null,
        settlementId: null,
      },
      usedDefaultRegion: true,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toHaveLength(1);
    expect(result.claims[0]?.location).toEqual({
      countryId: null,
      stateId: 'state-lakeshire',
      communityId: null,
      settlementId: null,
    });
  });

  it('uses defaultRegion only for the line without a TARGET', () => {
    const haystack = haystackOf('High winds via Port Aldin\nFlood threat.');
    const result = linkClaimsDeterministically({
      text: haystack,
      threatMentions: extractThreatMentions(haystack),
      locationMentions: mentionsFor(
        'High winds via Port Aldin\nFlood threat.',
        {
          'port aldin': portAldin,
        },
      ),
      defaultLocation: {
        countryId: null,
        stateId: 'state-lakeshire',
        communityId: null,
        settlementId: null,
      },
      usedDefaultRegion: true,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toHaveLength(1);
    expect(result.claims[0]?.location).toEqual({
      countryId: null,
      stateId: 'state-lakeshire',
      communityId: null,
      settlementId: null,
    });
  });

  it('links a location-only header to the next threat-only line', () => {
    const mirrorlake = hit(
      'community-mirrorlake',
      'mirrorlake',
      'state-lakeshire',
    );
    const midtown = hit('community-midtown', 'midtown', 'state-arcadia-city');
    const stateHit = {
      ...hit('state-lakeshire', 'lakeshire state', 'state-lakeshire'),
      region: {
        id: 'state-lakeshire',
        type: RegionType.STATE,
        name: 'Lakeshire',
        parentId: null,
        code: null,
        districtName: null,
      },
      community: null,
    } as IndexedLocationPhrase;
    const result = link(
      '🌪 Mirrorlake (Lakeshire state)\nHigh winds expected. Take shelter!\n🌪 Midtown\nHigh winds expected.',
      {
        mirrorlake,
        'lakeshire state': stateHit,
        midtown,
      },
    );
    expect(result.needsLlm).toBe(false);
    expect(result.claims.map((claim) => claim.threatType)).toEqual([
      ThreatType.STORM_WIND,
      ThreatType.STORM_WIND,
    ]);
    expect(result.claims.map((claim) => claim.location.communityId)).toEqual([
      'community-mirrorlake',
      'community-midtown',
    ]);
    expect(
      result.claims.some((claim) => claim.location.communityId === null),
    ).toBe(false);
  });

  it('links Telegram location headers with CRLF line breaks', () => {
    const mirrorlake = hit(
      'community-mirrorlake',
      'mirrorlake',
      'state-lakeshire',
    );
    const midtown = hit('community-midtown', 'midtown', 'state-arcadia-city');
    const stateHit = {
      ...hit('state-lakeshire', 'lakeshire state', 'state-lakeshire'),
      region: {
        id: 'state-lakeshire',
        type: RegionType.STATE,
        name: 'Lakeshire',
        parentId: null,
        code: null,
        districtName: null,
      },
      community: null,
    } as IndexedLocationPhrase;
    const result = link(
      '🌪 Mirrorlake (Lakeshire state)\r\nHigh winds expected. Take shelter!\r\n🌪 Midtown\r\nHigh winds expected.',
      {
        mirrorlake,
        'lakeshire state': stateHit,
        midtown,
      },
    );
    expect(result.needsLlm).toBe(false);
    expect(result.claims.map((claim) => claim.location.communityId)).toEqual([
      'community-mirrorlake',
      'community-midtown',
    ]);
  });

  it('does not carry a location header across another location header', () => {
    const mirrorlake = hit(
      'community-mirrorlake',
      'mirrorlake',
      'state-lakeshire',
    );
    const midtown = hit('community-midtown', 'midtown', 'state-arcadia-city');
    const result = link('Mirrorlake\nMidtown\nHigh winds expected.', {
      mirrorlake,
      midtown,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims.map((claim) => claim.location.communityId)).toEqual([
      'community-midtown',
    ]);
  });

  it('does not carry a location header across a blank line', () => {
    const mirrorlake = hit(
      'community-mirrorlake',
      'mirrorlake',
      'state-lakeshire',
    );
    const result = link('Mirrorlake\n\nHigh winds expected.', {
      mirrorlake,
    });
    expect(result.needsLlm).toBe(true);
    expect(result.claims).toHaveLength(0);
    expect(result.reason).toBe('threat_without_location');
  });

  it('sends an unpaired threat-only line to the LLM when there is no defaultRegion', () => {
    const result = link('High winds expected.', {});
    expect(result.needsLlm).toBe(true);
    expect(result.claims).toHaveLength(0);
    expect(result.reason).toBe('threat_without_location');
  });

  it('sets TARGET Reedmoor and NORTH for "from the south"', () => {
    const reedmoor = hit('community-reedmoor', 'reedmoor', 'state-lakeshire');
    const result = link('Tornadoes toward Reedmoor from the south', {
      reedmoor,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toEqual([
      expect.objectContaining({
        threatType: ThreatType.STORM_TORNADO,
        location: expect.objectContaining({
          communityId: 'community-reedmoor',
        }) as unknown,
        movementDirection: MovementDirection.NORTH,
      }),
    ]);
  });

  it('sets TARGET Port Aldin and SOUTH for "from the north toward Port Aldin"', () => {
    const result = link('High winds from the north toward Port Aldin', {
      'port aldin': portAldin,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toEqual([
      expect.objectContaining({
        location: expect.objectContaining({
          communityId: 'community-port-aldin',
        }) as unknown,
        movementDirection: MovementDirection.SOUTH,
      }),
    ]);
  });

  it('computes direction from VIA to TARGET for "via Port Aldin heading to Havenford"', () => {
    const portAldinVia = hit(
      'community-port-aldin',
      'port aldin',
      'state-southport',
      [-26, 42],
    );
    const havenford = hit(
      'community-havenford',
      'havenford',
      'state-westhaven',
      [-24, 42],
    );
    const result = link('High winds via Port Aldin heading to Havenford', {
      'port aldin': portAldinVia,
      havenford,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toHaveLength(1);
    expect(result.claims[0]?.location.communityId).toBe('community-havenford');
    expect(result.claims[0]?.movementDirection).toBe(MovementDirection.EAST);
  });

  it('sets TARGET Port Aldin with unknown direction for "heading toward Port Aldin"', () => {
    const result = link('High winds heading toward Port Aldin', {
      'port aldin': portAldin,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toEqual([
      expect.objectContaining({
        location: expect.objectContaining({
          communityId: 'community-port-aldin',
        }) as unknown,
        movementDirection: null,
      }),
    ]);
  });

  it('assigns direction per independent sentence', () => {
    const result = link(
      'High winds toward Port Aldin from the north. Flooding toward Bayside from the west.',
      {
        'port aldin': portAldin,
        bayside,
      },
    );
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toEqual([
      expect.objectContaining({
        threatType: ThreatType.STORM_WIND,
        location: expect.objectContaining({
          communityId: 'community-port-aldin',
        }) as unknown,
        movementDirection: MovementDirection.SOUTH,
      }),
      expect.objectContaining({
        threatType: ThreatType.FLOOD,
        location: expect.objectContaining({
          communityId: 'community-bayside',
        }) as unknown,
        movementDirection: MovementDirection.EAST,
      }),
    ]);
  });

  it('binds different courses in one strong segment to the matching TARGET', () => {
    const havenford = hit(
      'community-havenford',
      'havenford',
      'state-westhaven',
    );
    const result = link(
      'High winds toward Port Aldin on a northbound course, toward Havenford on an eastbound course',
      {
        'port aldin': portAldin,
        havenford,
      },
    );
    expect(result.needsLlm).toBe(false);
    expect(result.claims.map((claim) => claim.location.communityId)).toEqual([
      'community-port-aldin',
      'community-havenford',
    ]);
    expect(result.claims.map((claim) => claim.movementDirection)).toEqual([
      MovementDirection.NORTH,
      MovementDirection.EAST,
    ]);
  });

  it('binds inverted from-side courses in one strong segment to the matching TARGET', () => {
    const havenford = hit(
      'community-havenford',
      'havenford',
      'state-westhaven',
    );
    const result = link(
      'High winds toward Port Aldin from the south, toward Havenford from the north',
      {
        'port aldin': portAldin,
        havenford,
      },
    );
    expect(result.needsLlm).toBe(false);
    expect(result.claims.map((claim) => claim.location.communityId)).toEqual([
      'community-port-aldin',
      'community-havenford',
    ]);
    expect(result.claims.map((claim) => claim.movementDirection)).toEqual([
      MovementDirection.NORTH,
      MovementDirection.SOUTH,
    ]);
  });

  it('does not leak a first-TARGET direction onto a later TARGET', () => {
    const havenford = hit(
      'community-havenford',
      'havenford',
      'state-westhaven',
    );
    const result = link(
      'High winds toward Port Aldin from the south, Havenford',
      {
        'port aldin': portAldin,
        havenford,
      },
    );
    expect(result.needsLlm).toBe(false);
    expect(result.claims.map((claim) => claim.location.communityId)).toEqual([
      'community-port-aldin',
      'community-havenford',
    ]);
    expect(result.claims.map((claim) => claim.movementDirection)).toEqual([
      MovementDirection.NORTH,
      null,
    ]);
  });

  it('applies a trailing course to a coordinated TARGET group', () => {
    const ashford = hit('community-ashford', 'ashford', 'state-eastmarch');
    const thornbury = hit(
      'community-thornbury',
      'thornbury',
      'state-eastmarch',
    );
    const redcliff = hit('community-redcliff', 'redcliff', 'state-eastmarch');
    const result = link(
      'Tornadoes near Ashford, Thornbury and Redcliff on a westward course',
      {
        ashford,
        thornbury,
        redcliff,
      },
    );
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toHaveLength(3);
    expect(result.claims.map((claim) => claim.location.communityId)).toEqual([
      'community-ashford',
      'community-thornbury',
      'community-redcliff',
    ]);
    expect(result.claims.map((claim) => claim.movementDirection)).toEqual([
      MovementDirection.WEST,
      MovementDirection.WEST,
      MovementDirection.WEST,
    ]);
  });

  it('does not share a prefix course across different threats', () => {
    const havenford = hit(
      'community-havenford',
      'havenford',
      'state-westhaven',
    );
    const result = link(
      'High winds on a westward course toward Port Aldin, flooding toward Havenford',
      {
        'port aldin': portAldin,
        havenford,
      },
    );
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toEqual([
      expect.objectContaining({
        threatType: ThreatType.STORM_WIND,
        location: expect.objectContaining({
          communityId: 'community-port-aldin',
        }) as unknown,
        movementDirection: MovementDirection.WEST,
      }),
      expect.objectContaining({
        threatType: ThreatType.FLOOD,
        location: expect.objectContaining({
          communityId: 'community-havenford',
        }) as unknown,
        movementDirection: null,
      }),
    ]);
  });

  it('does not share a trailing course across different threats', () => {
    const havenford = hit(
      'community-havenford',
      'havenford',
      'state-westhaven',
    );
    const result = link(
      'High winds toward Port Aldin, flooding toward Havenford on a northbound course',
      {
        'port aldin': portAldin,
        havenford,
      },
    );
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toEqual([
      expect.objectContaining({
        threatType: ThreatType.STORM_WIND,
        location: expect.objectContaining({
          communityId: 'community-port-aldin',
        }) as unknown,
        movementDirection: null,
      }),
      expect.objectContaining({
        threatType: ThreatType.FLOOD,
        location: expect.objectContaining({
          communityId: 'community-havenford',
        }) as unknown,
        movementDirection: MovementDirection.NORTH,
      }),
    ]);
  });

  it('binds a trailing course to Mirrorlake and ignores parenthetical STATE', () => {
    const mirrorlake = hit(
      'community-mirrorlake',
      'mirrorlake',
      'state-lakeshire',
    );
    const result = link(
      'High winds Mirrorlake (Lakeshire state) on a westward course',
      {
        mirrorlake,
        'lakeshire state': lakeshireState('lakeshire state'),
      },
    );
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toEqual([
      expect.objectContaining({
        threatType: ThreatType.STORM_WIND,
        location: expect.objectContaining({
          communityId: 'community-mirrorlake',
          stateId: 'state-lakeshire',
        }) as unknown,
        movementDirection: MovementDirection.WEST,
      }),
    ]);
    expect(
      result.claims.some(
        (claim) =>
          claim.location.communityId === null &&
          claim.location.stateId === 'state-lakeshire',
      ),
    ).toBe(false);
  });

  it('binds a trailing course to a STATE when it is the only real TARGET', () => {
    const result = link(
      'High winds toward Lakeshire state on a westward course',
      {
        'lakeshire state': lakeshireState('lakeshire state'),
      },
    );
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toEqual([
      expect.objectContaining({
        threatType: ThreatType.STORM_WIND,
        location: {
          countryId: null,
          stateId: 'state-lakeshire',
          communityId: null,
          settlementId: null,
        },
        movementDirection: MovementDirection.WEST,
      }),
    ]);
  });

  it('classifies a named sensor alarm as COUNTRY INFO without a ThreatEvent-ready THREAT', () => {
    const result = linkWithCountry('Buoy B-12 alarm reported');
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toEqual([
      expect.objectContaining({
        kind: SignalKind.INFO,
        threatType: ThreatType.FLOOD_COASTAL,
        infoHorizon: InfoHorizon.SHORT_LIVED,
        location: arcadiaLocation,
        mentionedModels: ['Buoy B-12'],
      }),
    ]);
    expect(
      result.claims.some((claim) => claim.kind === SignalKind.THREAT),
    ).toBe(false);
  });

  it('classifies nationwide flood danger as one COUNTRY threat', () => {
    const result = link('Flood danger in all of Arcadia', {
      'all of arcadia': arcadia('all of arcadia'),
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toEqual([
      expect.objectContaining({
        kind: SignalKind.THREAT,
        threatType: ThreatType.FLOOD,
        location: arcadiaLocation,
      }),
    ]);
  });

  it('does not place hail on COUNTRY without an explicit nationwide target', () => {
    const result = linkWithCountry('Hailstorm');
    expect(result.claims).toEqual([]);
    expect(result.needsLlm).toBe(true);
    expect(result.reason).toBe('threat_without_location');
    const withDefault = linkClaimsDeterministically({
      text: haystackOf('Hailstorm'),
      threatMentions: extractThreatMentions(haystackOf('Hailstorm')),
      locationMentions: [],
      defaultLocation: southportStateLocation,
      countryLocation: arcadiaLocation,
      usedDefaultRegion: true,
    });
    expect(withDefault.claims).toEqual([
      expect.objectContaining({
        kind: SignalKind.THREAT,
        threatType: ThreatType.STORM_HAIL,
        location: southportStateLocation,
      }),
    ]);
  });

  it('uses source defaultRegion for river gauge INFO instead of implicit COUNTRY', () => {
    const haystack = haystackOf('River gauges rising');
    const result = linkClaimsDeterministically({
      text: haystack,
      threatMentions: extractThreatMentions(haystack),
      locationMentions: [],
      defaultLocation: southportStateLocation,
      countryLocation: arcadiaLocation,
      usedDefaultRegion: true,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toEqual([
      expect.objectContaining({
        kind: SignalKind.INFO,
        infoHorizon: InfoHorizon.SHORT_LIVED,
        location: southportStateLocation,
      }),
    ]);
  });

  it('uses source defaultRegion for a flood threat instead of implicit COUNTRY', () => {
    const haystack = haystackOf('Flood threat');
    const result = linkClaimsDeterministically({
      text: haystack,
      threatMentions: extractThreatMentions(haystack),
      locationMentions: [],
      defaultLocation: southportStateLocation,
      countryLocation: arcadiaLocation,
      usedDefaultRegion: true,
    });
    expect(result.needsLlm).toBe(false);
    expect(result.claims).toEqual([
      expect.objectContaining({
        kind: SignalKind.THREAT,
        threatType: ThreatType.FLOOD,
        location: southportStateLocation,
      }),
    ]);
  });

  it('keeps a null INFO horizon instead of defaulting to SHORT_LIVED', () => {
    const result = linkClaimsDeterministically({
      text: 'situation report',
      threatMentions: [
        {
          start: 0,
          end: 9,
          text: 'situation',
          kind: SignalKind.INFO,
          action: ThreatAction.UNKNOWN,
          threatType: null,
          infoHorizon: null,
          scopeHint: null,
          mentionedModels: [],
          matchedRule: 'custom',
          priority: 1,
          specificity: 0,
        },
      ],
      locationMentions: [],
      defaultLocation: southportStateLocation,
      countryLocation: arcadiaLocation,
      usedDefaultRegion: true,
    });
    expect(result.claims[0]?.infoHorizon).toBeNull();
  });
});
