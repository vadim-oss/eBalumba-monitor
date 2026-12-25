import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  RegionType,
  SignalKind,
  ThreatAction,
  ThreatScope,
  ThreatType,
} from '../common/enums';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import type { Region } from '../geo/entities/region.entity';
import type { IndexedLocationPhrase } from '../geo/location-alias-index';
import { locationFromHit } from '../processing/claims/location-from-hit';
import { signalScope } from '../threat/signal-scope';
import { eventIsRelevantForSelectedRegions } from '../threat/testing/threat-coverage.reference';
import type { VerifiedExperienceHit } from './verified-experience-hit';
import {
  resolveFromVerifiedNeighbors,
  type LocationAllowlist,
  type ResolverResult,
} from './local-experience-resolver';
import type {
  ClaimSkeletonItem,
  LocationPlaceholderMapping,
} from './claim-skeleton';
import { RagTextCanonicalizer } from './rag-text-canonicalizer';

/**
 * Local RAG geography parity: a CURRENT community claim resolved
 * by Local RAG keeps the parent geography the trusted deterministic hint of the
 * current message proves, exactly as the LLM path builds it.
 */

const ARCADIA = 'country-arcadia';
const HIGHMOOR_STATE = 'state-highmoor';
const SOUTHPORT_STATE = 'state-southport';
const HIGHCRAG = 'community-highcrag';
const PORT_ALDIN = 'community-port-aldin';
const DONOR_STATE = 'state-donor';

function region(id: string, type: RegionType, parentId: string | null): Region {
  return {
    id,
    name: id,
    type,
    parentId,
    code: null,
    officialRegionCode: null,
    districtName: null,
    threatCoverageParentId: null,
    geometry: null,
    center: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

const country = region(ARCADIA, RegionType.COUNTRY, null);
const highmoorState = region(HIGHMOOR_STATE, RegionType.STATE, ARCADIA);
const southportState = region(SOUTHPORT_STATE, RegionType.STATE, ARCADIA);

/** The alias hit the deterministic linker and the LLM path both resolve. */
function aliasHit(communityId: string, state: Region): IndexedLocationPhrase {
  return {
    origin: 'REGION_NAME',
    alias: null,
    region: region(communityId, RegionType.COMMUNITY, state.id),
    community: null,
    state,
    country,
    normalizedPhrase: communityId,
    firstToken: communityId,
  };
}

/** A deterministic claim hint as `linkClaimsDeterministically` produces it. */
function hint(input: {
  communityId: string;
  state: Region;
  start: number;
  end: number;
  source?: ClaimLocationSource;
  location?: Partial<ResolvedClaim['location']>;
  threatType?: ThreatType;
}): ResolvedClaim {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: input.threatType ?? ThreatType.STORM_WIND,
    locationMention: {
      text: input.communityId,
      start: input.start,
      end: input.end,
      role: LocationMentionRole.TARGET,
    },
    location: {
      ...locationFromHit(aliasHit(input.communityId, input.state)),
      ...input.location,
    },
    evidenceText: 'x',
    locationConfidence: 0.9,
    threatConfidence: 0.9,
    relationConfidence: 0.9,
    totalConfidence: 0.8,
    reasoningSummary: 'deterministic',
    movementDirection: null,
    locationSource: input.source ?? ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: [],
  };
}

function item(overrides: Partial<ClaimSkeletonItem> = {}): ClaimSkeletonItem {
  return {
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    role: LocationMentionRole.TARGET,
    scopeType: ThreatScope.COMMUNITY,
    movementDirection: null,
    infoHorizon: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    locationPlaceholder: 'COMMUNITY_1_1',
    ...overrides,
  };
}

/** Donor claims carry a different state: it must never reach the result. */
function donorClaim(regionId: string, index = 0): ResolvedClaim {
  return {
    ...hint({
      communityId: regionId,
      state: highmoorState,
      start: 50,
      end: 60,
    }),
    index,
    location: {
      countryId: 'country-donor',
      stateId: DONOR_STATE,
      communityId: regionId,
      settlementId: null,
    },
  };
}

function hits(
  skeleton: ClaimSkeletonItem[],
  donorMap: LocationPlaceholderMapping,
  claims: ResolvedClaim[],
): VerifiedExperienceHit[] {
  return ['a', 'b', 'c'].map((id, position) => ({
    experienceId: id,
    score: 0.99 - position * 0.001,
    claimSkeleton: skeleton,
    locationPlaceholders: donorMap,
    resolvedClaims: claims,
    processingPath: 'DETERMINISTIC',
    provenance: {
      messageUnderstandingRunId: `run-${id}`,
      rawMessageId: `raw-${id}`,
      sourceId: 'src',
      qualityStatus: 'VERIFIED',
    },
  }));
}

const CURRENT_MAP: LocationPlaceholderMapping = {
  COMMUNITY_1_1: {
    regionId: HIGHCRAG,
    provenance: ClaimLocationSource.CURRENT,
    mentionText: 'Highcrag',
    start: 10,
    end: 18,
  },
};

function allowlist(
  overrides: Partial<LocationAllowlist> = {},
): LocationAllowlist {
  return {
    currentRegionIds: new Set([HIGHCRAG]),
    replyItems: [],
    defaultRegionId: null,
    ...overrides,
  };
}

function failureReasons(result: ResolverResult): string[] {
  if (result.ok) {
    throw new Error('Expected resolver failure, got success');
  }
  return result.reasons;
}

function resolve(input: {
  skeleton?: ClaimSkeletonItem[];
  queryMap?: LocationPlaceholderMapping;
  donorMap?: LocationPlaceholderMapping;
  donorClaims?: ResolvedClaim[];
  allowlist?: LocationAllowlist;
  hints?: ResolvedClaim[];
}) {
  const skeleton = input.skeleton ?? [item()];
  return resolveFromVerifiedNeighbors({
    hits: hits(
      skeleton,
      input.donorMap ?? { COMMUNITY_1_1: { regionId: PORT_ALDIN } },
      input.donorClaims ?? [donorClaim(PORT_ALDIN)],
    ),
    queryPlaceholders: input.queryMap ?? CURRENT_MAP,
    allowlist: input.allowlist ?? allowlist(),
    similarityThreshold: 0.95,
    minVerifiedNeighbors: 3,
    minSkeletonAgreement: 1,
    conflictingMargin: 0.02,
    currentMessageText: 'Storms to Highcrag',
    currentRawMessageId: 'raw-current',
    deterministicHints: input.hints ?? [],
  });
}

function onlyLocation(result: ReturnType<typeof resolve>) {
  expect(result).toMatchObject({ ok: true });
  expect(result.claims).toHaveLength(1);
  return result.claims[0].location;
}

const trusted = () =>
  hint({ communityId: HIGHCRAG, state: highmoorState, start: 10, end: 18 });

describe('Local RAG geography parity', () => {
  it('1. keeps communityId, stateId and countryId of a CURRENT community claim', () => {
    const result = resolve({ hints: [trusted()] });

    expect(onlyLocation(result)).toEqual({
      countryId: ARCADIA,
      stateId: HIGHMOOR_STATE,
      communityId: HIGHCRAG,
      settlementId: null,
    });
    // The skeleton scope stays COMMUNITY: the claim targets the community.
    expect(result.claims[0].locationSource).toBe(ClaimLocationSource.CURRENT);
    expect(result.claims[0].locationMention).toMatchObject({
      start: 10,
      end: 18,
    });
  });

  it('2. matches the LLM path geography for the same trusted alias hit', () => {
    const llmLocation = locationFromHit(aliasHit(HIGHCRAG, highmoorState));

    expect(onlyLocation(resolve({ hints: [trusted()] }))).toEqual(llmLocation);
  });

  it('3. makes the event selectable by its state in /threats/current coverage', () => {
    const eventFor = (location: ResolvedClaim['location']) => {
      const scope = signalScope({
        communityIds: location.communityId ? [location.communityId] : [],
        stateIds: location.stateId ? [location.stateId] : [],
      });
      return {
        scopeType: ThreatScope.COMMUNITY,
        countryId: location.countryId,
        stateId: scope.stateId,
        communityId: scope.communityId,
      };
    };
    const byState = [{ id: HIGHMOOR_STATE, threatCoverageParentId: null }];

    expect(
      eventIsRelevantForSelectedRegions(
        eventFor(onlyLocation(resolve({ hints: [trusted()] }))),
        byState,
      ),
    ).toBe(true);
    // Without a trusted hint the previous, community-only result stays.
    expect(
      eventIsRelevantForSelectedRegions(
        eventFor(onlyLocation(resolve({}))),
        byState,
      ),
    ).toBe(false);
  });

  it('4. never moves the parents of one location to another claim', () => {
    const skeleton = [
      item({ locationPlaceholder: 'COMMUNITY_1_1' }),
      item({
        locationPlaceholder: 'COMMUNITY_1_2',
        threatType: ThreatType.FLOOD,
      }),
    ];
    const queryMap: LocationPlaceholderMapping = {
      COMMUNITY_1_1: { ...CURRENT_MAP.COMMUNITY_1_1 },
      COMMUNITY_1_2: {
        regionId: PORT_ALDIN,
        provenance: ClaimLocationSource.CURRENT,
        mentionText: 'Port Aldin',
        start: 30,
        end: 40,
      },
    };
    const result = resolve({
      skeleton,
      queryMap,
      donorMap: {
        COMMUNITY_1_1: { regionId: 'x' },
        COMMUNITY_1_2: { regionId: 'y' },
      },
      donorClaims: [donorClaim('x', 0), donorClaim('y', 1)],
      allowlist: allowlist({
        currentRegionIds: new Set([HIGHCRAG, PORT_ALDIN]),
      }),
      // Reversed order; the Port Aldin hint shares kind/action with claim 0.
      hints: [
        hint({
          communityId: PORT_ALDIN,
          state: southportState,
          start: 30,
          end: 40,
        }),
        trusted(),
      ],
    });

    expect(result).toMatchObject({ ok: true });
    expect(result.claims.map((claim) => claim.location)).toEqual([
      {
        countryId: ARCADIA,
        stateId: HIGHMOOR_STATE,
        communityId: HIGHCRAG,
        settlementId: null,
      },
      {
        countryId: ARCADIA,
        stateId: SOUTHPORT_STATE,
        communityId: PORT_ALDIN,
        settlementId: null,
      },
    ]);
  });

  const COMMUNITY_ONLY = {
    countryId: null,
    stateId: null,
    communityId: HIGHCRAG,
    settlementId: null,
  };

  it.each([
    [
      'another region',
      [
        hint({
          communityId: PORT_ALDIN,
          state: southportState,
          start: 10,
          end: 18,
        }),
      ],
    ],
    [
      'another mention span',
      [
        hint({
          communityId: HIGHCRAG,
          state: highmoorState,
          start: 11,
          end: 18,
        }),
      ],
    ],
    [
      'a REPLY hint',
      [
        hint({
          communityId: HIGHCRAG,
          state: highmoorState,
          start: 10,
          end: 18,
          source: ClaimLocationSource.REPLY,
        }),
      ],
    ],
    [
      'a settlement inside the community',
      [
        hint({
          communityId: HIGHCRAG,
          state: highmoorState,
          start: 10,
          end: 18,
          location: { settlementId: 'settlement-x' },
        }),
      ],
    ],
    [
      'a hint without a state',
      [
        hint({
          communityId: HIGHCRAG,
          state: highmoorState,
          start: 10,
          end: 18,
          location: { stateId: null },
        }),
      ],
    ],
    [
      'a hint without a country',
      [
        hint({
          communityId: HIGHCRAG,
          state: highmoorState,
          start: 10,
          end: 18,
          location: { countryId: null },
        }),
      ],
    ],
    [
      'hints disagreeing on the state',
      [
        trusted(),
        hint({
          communityId: HIGHCRAG,
          state: southportState,
          start: 10,
          end: 18,
          threatType: ThreatType.FLOOD,
        }),
      ],
    ],
    [
      'one of two hints without parents',
      [
        trusted(),
        hint({
          communityId: HIGHCRAG,
          state: highmoorState,
          start: 10,
          end: 18,
          location: { stateId: null, countryId: null },
        }),
      ],
    ],
    ['no hint at all', []],
  ])('5. does not use %s', (_, hints) => {
    expect(onlyLocation(resolve({ hints }))).toEqual(COMMUNITY_ONLY);
  });

  it('5. accepts several hints of one mention when they agree on everything', () => {
    const agreeing = [
      trusted(),
      hint({
        communityId: HIGHCRAG,
        state: highmoorState,
        start: 10,
        end: 18,
        threatType: ThreatType.FLOOD,
      }),
    ];

    expect(onlyLocation(resolve({ hints: agreeing }))).toMatchObject({
      countryId: ARCADIA,
      stateId: HIGHMOOR_STATE,
    });
  });

  it('6. keeps STATE and COUNTRY results unchanged', () => {
    const stateMap: LocationPlaceholderMapping = {
      COMMUNITY_1_1: { ...CURRENT_MAP.COMMUNITY_1_1, regionId: HIGHMOOR_STATE },
    };
    const stateHint = {
      ...trusted(),
      location: locationFromHit({
        ...aliasHit(HIGHCRAG, highmoorState),
        region: highmoorState,
      }),
    };
    const state = resolve({
      skeleton: [item({ scopeType: ThreatScope.STATE })],
      queryMap: stateMap,
      donorMap: { COMMUNITY_1_1: { regionId: SOUTHPORT_STATE } },
      allowlist: allowlist({ currentRegionIds: new Set([HIGHMOOR_STATE]) }),
      hints: [stateHint],
    });
    expect(onlyLocation(state)).toEqual({
      countryId: null,
      stateId: HIGHMOOR_STATE,
      communityId: null,
      settlementId: null,
    });

    const countryMap: LocationPlaceholderMapping = {
      COMMUNITY_1_1: { ...CURRENT_MAP.COMMUNITY_1_1, regionId: ARCADIA },
    };
    const countryResult = resolve({
      skeleton: [item({ scopeType: ThreatScope.COUNTRY })],
      queryMap: countryMap,
      donorMap: { COMMUNITY_1_1: { regionId: 'country-x' } },
      allowlist: allowlist({ currentRegionIds: new Set([ARCADIA]) }),
      hints: [
        {
          ...trusted(),
          location: {
            countryId: ARCADIA,
            stateId: null,
            communityId: null,
            settlementId: null,
          },
        },
      ],
    });
    expect(onlyLocation(countryResult)).toEqual({
      countryId: ARCADIA,
      stateId: null,
      communityId: null,
      settlementId: null,
    });
  });

  it('6. keeps REPLY results unchanged even with a matching reply hint', () => {
    const replyMap: LocationPlaceholderMapping = {
      COMMUNITY_1_1: {
        regionId: HIGHCRAG,
        provenance: ClaimLocationSource.REPLY,
        mentionText: 'Highcrag',
        start: 10,
        end: 18,
        rawMessageId: 'raw-parent',
        replyDepth: 1,
      },
    };
    const result = resolve({
      skeleton: [item({ locationSource: ClaimLocationSource.REPLY })],
      queryMap: replyMap,
      donorMap: {
        COMMUNITY_1_1: {
          regionId: PORT_ALDIN,
          provenance: ClaimLocationSource.REPLY,
          rawMessageId: 'raw-donor-parent',
          replyDepth: 1,
        },
      },
      allowlist: allowlist({
        currentRegionIds: new Set(),
        replyItems: [
          {
            rawMessageId: 'raw-parent',
            depth: 1,
            regionIds: new Set([HIGHCRAG]),
          },
        ],
      }),
      hints: [
        trusted(),
        hint({
          communityId: HIGHCRAG,
          state: highmoorState,
          start: 10,
          end: 18,
          source: ClaimLocationSource.REPLY,
        }),
      ],
    });

    expect(onlyLocation(result)).toEqual(COMMUNITY_ONLY);
  });

  it('6. keeps DEFAULT results unchanged', () => {
    const result = resolve({
      skeleton: [
        item({
          locationSource: ClaimLocationSource.DEFAULT,
          locationPlaceholder: null,
        }),
      ],
      queryMap: {},
      donorMap: {},
      allowlist: allowlist({
        currentRegionIds: new Set(),
        defaultRegionId: HIGHCRAG,
      }),
      hints: [trusted()],
    });

    expect(onlyLocation(result)).toEqual(COMMUNITY_ONLY);
  });

  it('7. never takes parent geography from the donor experience', () => {
    const withoutHint = onlyLocation(resolve({}));
    const withHint = onlyLocation(resolve({ hints: [trusted()] }));

    expect(withoutHint.stateId).toBeNull();
    expect(withoutHint.countryId).toBeNull();
    expect(withHint.stateId).toBe(HIGHMOOR_STATE);
    expect(JSON.stringify([withoutHint, withHint])).not.toContain(DONOR_STATE);
    expect(JSON.stringify([withoutHint, withHint])).not.toContain(
      'country-donor',
    );
  });

  it('8. keeps the allowlist and provenance gates', () => {
    const outsideAllowlist = resolve({
      hints: [trusted()],
      allowlist: allowlist({ currentRegionIds: new Set([PORT_ALDIN]) }),
    });
    expect(outsideAllowlist.ok).toBe(false);
    expect(failureReasons(outsideAllowlist)).toEqual(
      expect.arrayContaining(['ALLOWLIST']),
    );

    const wrongProvenance = resolve({
      hints: [trusted()],
      queryMap: {
        COMMUNITY_1_1: {
          ...CURRENT_MAP.COMMUNITY_1_1,
          provenance: ClaimLocationSource.REPLY,
        },
      },
    });
    expect(wrongProvenance.ok).toBe(false);
    expect(failureReasons(wrongProvenance)).toEqual(
      expect.arrayContaining(['LOC_PROVENANCE_MISMATCH']),
    );
  });

  it('8. leaves the canonical representation, skeleton and mapping unchanged', () => {
    const canonicalizer = new RagTextCanonicalizer();
    const base = onlyLocation(resolve({}));
    const withParents = onlyLocation(resolve({ hints: [trusted()] }));
    const contextOf = (location: ResolvedClaim['location']) =>
      canonicalizer.canonicalizeContext({
        currentText: 'Storms to Highcrag',
        currentMentions: [
          {
            start: 10,
            end: 18,
            text: 'Highcrag',
            regionId: HIGHCRAG,
            unresolved: false,
            candidateGroup: [],
          },
        ],
        replies: [],
        claims: [{ ...trusted(), location }] as never,
        sourceNamespace: null,
      });

    const before = contextOf(base);
    const after = contextOf(withParents);
    expect(after.contextRepresentation).toBe(before.contextRepresentation);
    expect(after.currentCanonicalText).toBe(before.currentCanonicalText);
    expect(after.claimSkeleton).toEqual(before.claimSkeleton);
    expect(after.locationPlaceholders).toEqual(before.locationPlaceholders);
    expect(after.claimSkeleton[0]?.scopeType).toBe(ThreatScope.COMMUNITY);
  });
});
