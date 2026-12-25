import {
  ClaimContextRelation,
  ClaimLocationSource,
  InfoHorizon,
  LocationMentionRole,
  RegionType,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import type { IndexedLocationPhrase } from '../../geo/location-alias-index';
import {
  DeterministicClaimRejection,
  evaluateDeterministicClaimGate,
  type DeterministicClaimGateInput,
} from './deterministic-claim-gate';
import type { LocationMentionOccurrence } from './location-mentions';

const RIVERTON = {
  start: 20,
  end: 28,
  text: 'riverton',
  communityId: 'RIVERTON',
};
const HARBOUR = {
  start: 45,
  end: 62,
  text: 'lakeshire harbour',
  communityId: 'LAKESHIRE_HARBOUR',
};

function claim(
  place: typeof RIVERTON,
  overrides: Partial<ResolvedClaim> = {},
): ResolvedClaim {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_TORNADO,
    locationMention: {
      text: place.text,
      start: place.start,
      end: place.end,
      role: LocationMentionRole.TARGET,
    },
    location: {
      countryId: 'ARCADIA',
      stateId: 'NORTHFIELD',
      communityId: place.communityId,
      settlementId: null,
    },
    evidenceText: 'tornado spotted near riverton',
    locationConfidence: 0.9,
    threatConfidence: 0.88,
    relationConfidence: 0.9,
    totalConfidence: 0,
    reasoningSummary: 'one_threat_many_locations',
    movementDirection: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    infoHorizon: null,
    earliestMinutes: null,
    latestMinutes: null,
    mentionedModels: [],
    ...overrides,
  };
}

function mention(
  place: typeof RIVERTON,
  resolved = true,
): LocationMentionOccurrence {
  const hit = {
    normalizedPhrase: place.text,
    region: { id: place.communityId, type: RegionType.COMMUNITY },
  } as unknown as IndexedLocationPhrase;
  return {
    start: place.start,
    end: place.end,
    text: place.text,
    normalizedPhrase: place.text,
    resolvedHit: resolved ? hit : null,
    candidates: resolved ? [hit] : [hit, hit],
    role: LocationMentionRole.TARGET,
  };
}

function input(
  overrides: Partial<DeterministicClaimGateInput> = {},
): DeterministicClaimGateInput {
  return {
    enabled: true,
    hints: [claim(RIVERTON), claim(HARBOUR, { index: 1 })],
    linkingNeedsLlm: false,
    locationMentions: [mention(RIVERTON), mention(HARBOUR)],
    ambiguousLocationCount: 0,
    ambiguousPhrases: [],
    contractMatched: false,
    contractValidated: false,
    isReply: false,
    hasReplyReference: false,
    ...overrides,
  };
}

function rejectionOf(
  overrides: Partial<DeterministicClaimGateInput>,
): DeterministicClaimRejection | null {
  const result = evaluateDeterministicClaimGate(input(overrides));
  return result.finalized ? null : result.rejection;
}

const REJECTION_CASES: Array<
  [DeterministicClaimRejection, Partial<DeterministicClaimGateInput>]
> = [
  [DeterministicClaimRejection.DISABLED, { enabled: false }],
  [
    DeterministicClaimRejection.CONTRACT_NOT_VALIDATED,
    { contractMatched: true, contractValidated: false },
  ],
  [DeterministicClaimRejection.REPLY_CONTEXT, { isReply: true }],
  [DeterministicClaimRejection.REPLY_REFERENCE, { hasReplyReference: true }],
  [DeterministicClaimRejection.LINKING_INCOMPLETE, { linkingNeedsLlm: true }],
  [DeterministicClaimRejection.NO_CLAIMS, { hints: [] }],
  [
    DeterministicClaimRejection.AMBIGUOUS_LOCATION,
    { locationMentions: [mention(RIVERTON), mention(HARBOUR, false)] },
  ],
  [
    DeterministicClaimRejection.NON_THREAT_CLAIM,
    {
      hints: [
        claim(RIVERTON, {
          kind: SignalKind.INFO,
          threatType: null,
          infoHorizon: InfoHorizon.LONG_LIVED,
        }),
      ],
    },
  ],
  [
    DeterministicClaimRejection.IMPLICIT_LOCATION,
    {
      hints: [
        claim(RIVERTON, {
          locationSource: ClaimLocationSource.DEFAULT,
          locationMention: {
            text: null,
            start: null,
            end: null,
            role: LocationMentionRole.TARGET,
          },
        }),
      ],
    },
  ],
  [
    DeterministicClaimRejection.INCOMPLETE_CLAIM,
    { hints: [claim(RIVERTON, { threatType: ThreatType.UNKNOWN })] },
  ],
  [
    DeterministicClaimRejection.UNCLEAR_ACTION,
    { hints: [claim(RIVERTON, { action: ThreatAction.UNKNOWN })] },
  ],
  [
    DeterministicClaimRejection.CONFLICTING_ACTIONS,
    {
      hints: [
        claim(RIVERTON),
        claim(HARBOUR, { index: 1, action: ThreatAction.END }),
      ],
    },
  ],
  [
    DeterministicClaimRejection.MULTIPLE_HAZARD_TYPES,
    {
      hints: [
        claim(RIVERTON, { threatType: ThreatType.FLOOD_FLASH }),
        claim(HARBOUR, { index: 1, threatType: ThreatType.WILDFIRE }),
      ],
    },
  ],
  [
    DeterministicClaimRejection.INVALID_CLAIM,
    { hints: [claim(RIVERTON, { relationConfidence: 1.5 })] },
  ],
];

describe('evaluateDeterministicClaimGate', () => {
  it('finalizes one hazard type over resolved, named places', () => {
    const result = evaluateDeterministicClaimGate(input());
    expect(result.finalized).toBe(true);
    if (!result.finalized) {
      return;
    }
    expect(result.claims.map((item) => item.location.communityId)).toEqual([
      'RIVERTON',
      'LAKESHIRE_HARBOUR',
    ]);
    expect(result.claims.map((item) => item.index)).toEqual([0, 1]);
    expect(
      result.claims.every(
        (item) => item.threatType === ThreatType.STORM_TORNADO,
      ),
    ).toBe(true);
  });

  it('finalizes an all-clear END', () => {
    const result = evaluateDeterministicClaimGate(
      input({
        hints: [claim(RIVERTON, { action: ThreatAction.END })],
        locationMentions: [mention(RIVERTON)],
      }),
    );
    expect(result.finalized).toBe(true);
  });

  it('resolves a family root next to one sub-type to the sub-type', () => {
    const result = evaluateDeterministicClaimGate(
      input({
        hints: [
          claim(RIVERTON, { threatType: ThreatType.STORM }),
          claim(RIVERTON, { index: 1 }),
          claim(HARBOUR, { index: 2, threatType: ThreatType.STORM }),
        ],
      }),
    );
    expect(result.finalized).toBe(true);
    if (!result.finalized) {
      return;
    }
    expect(
      result.claims.map((item) => [
        item.location.communityId,
        item.threatType,
        item.index,
      ]),
    ).toEqual([
      ['RIVERTON', ThreatType.STORM_TORNADO, 0],
      ['LAKESHIRE_HARBOUR', ThreatType.STORM_TORNADO, 1],
    ]);
  });

  it.each(REJECTION_CASES)('rejects with %s', (rejection, overrides) => {
    expect(rejectionOf(overrides)).toBe(rejection);
  });

  it('counts ambiguous hits that did not become a mention as ambiguous', () => {
    expect(rejectionOf({ ambiguousLocationCount: 1 })).toBe(
      DeterministicClaimRejection.AMBIGUOUS_LOCATION,
    );
  });

  it('does not reduce two sub-types of one family', () => {
    expect(
      rejectionOf({
        hints: [
          claim(RIVERTON, { threatType: ThreatType.STORM_HAIL }),
          claim(HARBOUR, { index: 1 }),
        ],
      }),
    ).toBe(DeterministicClaimRejection.MULTIPLE_HAZARD_TYPES);
  });

  it('has one rejection case per reason', () => {
    expect(REJECTION_CASES.map(([reason]) => reason).sort()).toEqual(
      Object.values(DeterministicClaimRejection).sort(),
    );
  });
});

const MILLBROOK = {
  start: 20,
  end: 29,
  text: 'millbrook',
  communityId: 'WESTMOOR',
};

/** An unresolved mention tied between `regionIds` (top tier). */
function tiedMention(
  place: typeof MILLBROOK,
  regionIds = ['WESTMOOR', 'GREYWATER'],
): LocationMentionOccurrence {
  return {
    start: place.start,
    end: place.end,
    text: place.text,
    normalizedPhrase: place.text,
    resolvedHit: null,
    candidates: regionIds.map(
      (id) =>
        ({
          normalizedPhrase: place.text,
          region: { id, type: RegionType.COMMUNITY },
        }) as unknown as IndexedLocationPhrase,
    ),
    role: LocationMentionRole.TARGET,
  };
}

/** The deterministic hint for a tied mention: no place yet. */
function unplaced(
  place: typeof MILLBROOK,
  overrides: Partial<ResolvedClaim> = {},
): ResolvedClaim {
  return claim(place, {
    location: {
      countryId: null,
      stateId: null,
      communityId: null,
      settlementId: null,
    },
    ...overrides,
  });
}

function tieInput(
  overrides: Partial<DeterministicClaimGateInput> = {},
): DeterministicClaimGateInput {
  return input({
    hints: [claim(RIVERTON), unplaced(MILLBROOK, { index: 1 })],
    locationMentions: [mention(RIVERTON), tiedMention(MILLBROOK)],
    ambiguousLocationCount: 2,
    ambiguousPhrases: ['millbrook', 'millbrook'],
    ...overrides,
  });
}

describe('evaluateDeterministicClaimGate with a top-tier tie', () => {
  it('returns the claims and the tie group when the tie is the only reason', () => {
    const result = evaluateDeterministicClaimGate(tieInput());

    expect(result).toMatchObject({
      finalized: false,
      rejection: DeterministicClaimRejection.AMBIGUOUS_LOCATION,
    });
    if (result.finalized || !result.ambiguity) {
      throw new Error('expected an ambiguity-only result');
    }
    expect(result.ambiguity.groups).toEqual([
      {
        normalizedPhrase: 'millbrook',
        start: 20,
        end: 29,
        regionIds: ['WESTMOOR', 'GREYWATER'],
      },
    ]);
    expect(
      result.ambiguity.claims.map((item) => [
        item.index,
        item.location.communityId,
        item.threatType,
      ]),
    ).toEqual([
      [0, 'RIVERTON', ThreatType.STORM_TORNADO],
      [1, null, ThreatType.STORM_TORNADO],
    ]);
  });

  it('keeps two tied mentions of one hazard type as two claims', () => {
    const second = { ...MILLBROOK, start: 40, end: 49 };
    const result = evaluateDeterministicClaimGate(
      tieInput({
        hints: [
          unplaced(MILLBROOK, { threatType: ThreatType.STORM }),
          unplaced(second, { index: 1 }),
        ],
        locationMentions: [tiedMention(MILLBROOK), tiedMention(second)],
      }),
    );
    expect(
      !result.finalized && result.ambiguity?.claims.map((item) => item.index),
    ).toEqual([0, 1]);
  });

  const MIXED_REASONS: Array<[string, Partial<DeterministicClaimGateInput>]> = [
    [
      'two unrelated hazard types',
      {
        hints: [
          claim(RIVERTON, { threatType: ThreatType.WILDFIRE }),
          unplaced(MILLBROOK, { index: 1 }),
        ],
      },
    ],
    [
      'an unclear action',
      {
        hints: [
          claim(RIVERTON),
          unplaced(MILLBROOK, { index: 1, action: ThreatAction.UNKNOWN }),
        ],
      },
    ],
    [
      'a tied claim without a hazard type',
      {
        hints: [
          claim(RIVERTON),
          unplaced(MILLBROOK, { index: 1, threatType: ThreatType.UNKNOWN }),
        ],
      },
    ],
    [
      'a tied place in a VIA role',
      {
        hints: [
          claim(RIVERTON),
          unplaced(MILLBROOK, {
            index: 1,
            locationMention: {
              text: 'millbrook',
              start: 20,
              end: 29,
              role: LocationMentionRole.VIA,
            },
          }),
        ],
      },
    ],
    [
      'an unresolved mention with a single candidate region',
      {
        locationMentions: [
          mention(RIVERTON),
          tiedMention(MILLBROOK, ['WESTMOOR', 'WESTMOOR']),
        ],
      },
    ],
    [
      'an ambiguous hit outside every mention',
      { ambiguousPhrases: ['millbrook', 'riverton'] },
    ],
    ['no claim on the tied mention', { hints: [claim(RIVERTON)] }],
    ['a reply', { isReply: true }],
  ];

  it.each(MIXED_REASONS)(
    'rejects without the agent hand-off for %s',
    (_reason, overrides) => {
      const result = evaluateDeterministicClaimGate(tieInput(overrides));
      expect(result.finalized).toBe(false);
      expect(!result.finalized && result.ambiguity).toBeFalsy();
    },
  );
});
