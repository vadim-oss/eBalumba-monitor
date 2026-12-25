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
import { RagTextCanonicalizer } from './rag-text-canonicalizer';
import { buildClaimSkeleton, occurrencesOf } from './claim-skeleton';
import type { PlaceholderGeo } from './hierarchical-placeholders';
import {
  TEST_GEO_COUNTRY,
  geoOf,
  inStateGeo,
  stateGeo,
} from './dataset/fixtures/placeholder-geo';

const PORT_ALDIN = '11111111-1111-1111-1111-111111111111';
const HAVENFORD = '22222222-2222-2222-2222-222222222222';
const HIGHCRAG = '33333333-3333-3333-3333-333333333333';
const GRANITEFALL = '44444444-4444-4444-4444-444444444444';
const STATE = '55555555-5555-5555-5555-555555555555';
const COMMUNITY = '66666666-6666-6666-6666-666666666666';
const SETTLEMENT = '77777777-7777-7777-7777-777777777777';
const STATE_SOUTHPORT = 'state-southport';
const STATE_WESTHAVEN = 'state-westhaven';
const STATE_HIGHMOOR = 'state-highmoor';
const STATE_STONEREACH = 'state-stonereach';

/** Proven geo of each test region (hierarchical placeholders need it). */
const GEO: Record<string, PlaceholderGeo> = {
  [PORT_ALDIN]: inStateGeo(STATE_SOUTHPORT),
  [HAVENFORD]: inStateGeo(STATE_WESTHAVEN),
  [HIGHCRAG]: inStateGeo(STATE_HIGHMOOR),
  [GRANITEFALL]: inStateGeo(STATE_STONEREACH),
  [STATE]: stateGeo(STATE),
  [COMMUNITY]: inStateGeo(STATE),
  [SETTLEMENT]: geoOf(SETTLEMENT, RegionType.SETTLEMENT, [
    { id: TEST_GEO_COUNTRY, type: RegionType.COUNTRY },
    { id: STATE, type: RegionType.STATE },
    { id: COMMUNITY, type: RegionType.COMMUNITY },
  ]),
};

function claim(
  overrides: Partial<ResolvedClaim> & {
    location: ResolvedClaim['location'];
  },
): ResolvedClaim {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    locationMention: {
      text: 'port aldin',
      start: 9,
      end: 19,
      role: LocationMentionRole.TARGET,
    },
    evidenceText: 'x',
    locationConfidence: 0.9,
    threatConfidence: 0.9,
    relationConfidence: 0.9,
    totalConfidence: 0.8,
    reasoningSummary: 't',
    movementDirection: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    ...overrides,
  } as ResolvedClaim;
}

function span(text: string, fragment: string, regionId: string) {
  const start = text.indexOf(fragment);
  return {
    start,
    end: start + fragment.length,
    text: fragment,
    regionId,
    geo: GEO[regionId] ?? null,
  };
}

describe('RagTextCanonicalizer and ClaimSkeleton', () => {
  const canonicalizer = new RagTextCanonicalizer();

  it('replaces different cities with the same placeholder structure', () => {
    const first =
      'All clear for high winds in Port Aldin. Flood heading to Havenford';
    const second =
      'All clear for high winds in Highcrag. Flood heading to Granitefall';
    const left = canonicalizer.canonicalize({
      text: first,
      mentions: [
        span(first, 'Port Aldin', PORT_ALDIN),
        span(first, 'Havenford', HAVENFORD),
      ],
    });
    const right = canonicalizer.canonicalize({
      text: second,
      mentions: [
        span(second, 'Highcrag', HIGHCRAG),
        span(second, 'Granitefall', GRANITEFALL),
      ],
    });
    expect(left.canonicalText).toBe(
      'All clear for high winds in COMMUNITY_1_1. Flood heading to COMMUNITY_2_1',
    );
    expect(right.canonicalText).toBe(left.canonicalText);
    expect(left.locationPlaceholders.COMMUNITY_1_1).toMatchObject({
      regionId: PORT_ALDIN,
      provenance: ClaimLocationSource.CURRENT,
      mentionText: 'Port Aldin',
      replyRawMessageId: null,
      replyDepth: null,
    });
    expect(right.locationPlaceholders.COMMUNITY_1_1).toMatchObject({
      regionId: HIGHCRAG,
      provenance: ClaimLocationSource.CURRENT,
      mentionText: 'Highcrag',
      replyRawMessageId: null,
      replyDepth: null,
    });
  });

  it('assigns placeholders by text occurrence and preserves newlines', () => {
    const text =
      'Flood heading to Havenford\nAll clear for high winds in Port Aldin';
    const result = canonicalizer.canonicalize({
      text,
      mentions: [
        span(text, 'Port Aldin', PORT_ALDIN),
        span(text, 'Havenford', HAVENFORD),
      ],
      claims: [
        claim({
          index: 0,
          location: {
            countryId: null,
            stateId: STATE,
            communityId: PORT_ALDIN,
            settlementId: null,
          },
        }),
        claim({
          index: 1,
          threatType: ThreatType.FLOOD,
          location: {
            countryId: null,
            stateId: STATE,
            communityId: HAVENFORD,
            settlementId: null,
          },
        }),
      ],
    });
    expect(result.canonicalText).toBe(
      'Flood heading to COMMUNITY_1_1\nAll clear for high winds in COMMUNITY_2_1',
    );
    expect(result.locationPlaceholders).toMatchObject({
      COMMUNITY_1_1: {
        regionId: HAVENFORD,
        provenance: ClaimLocationSource.CURRENT,
        mentionText: 'Havenford',
        replyRawMessageId: null,
        replyDepth: null,
      },
      COMMUNITY_2_1: {
        regionId: PORT_ALDIN,
        provenance: ClaimLocationSource.CURRENT,
        mentionText: 'Port Aldin',
        replyRawMessageId: null,
        replyDepth: null,
      },
    });
    expect(result.claimSkeleton[0]?.locationPlaceholder).toBe('COMMUNITY_2_1');
    expect(result.claimSkeleton[1]?.locationPlaceholder).toBe('COMMUNITY_1_1');
  });

  it('does not create placeholders for unused parent UUIDs', () => {
    const text = 'Storm cell over Port Aldin';
    const result = canonicalizer.canonicalize({
      text,
      mentions: [span(text, 'Port Aldin', PORT_ALDIN)],
      claims: [
        claim({
          location: {
            countryId: 'country-arcadia',
            stateId: STATE,
            communityId: PORT_ALDIN,
            settlementId: null,
          },
        }),
      ],
    });
    expect(Object.keys(result.locationPlaceholders)).toEqual(['COMMUNITY_1_1']);
    expect(result.locationPlaceholders.COMMUNITY_1_1).toMatchObject({
      regionId: PORT_ALDIN,
      provenance: ClaimLocationSource.CURRENT,
      mentionText: 'Port Aldin',
      start: text.indexOf('Port Aldin'),
      end: text.indexOf('Port Aldin') + 'Port Aldin'.length,
      replyRawMessageId: null,
      replyDepth: null,
    });
    expect(result.claimSkeleton[0]?.locationPlaceholder).toBe('COMMUNITY_1_1');
    expect(result.claimSkeleton[0]?.scopeType).toBe(ThreatScope.COMMUNITY);
  });

  it('gives SETTLEMENT priority over COMMUNITY', () => {
    const text = 'Gas leak in Calderwick';
    const result = canonicalizer.canonicalize({
      text,
      mentions: [span(text, 'Calderwick', SETTLEMENT)],
      claims: [
        claim({
          location: {
            countryId: null,
            stateId: STATE,
            communityId: COMMUNITY,
            settlementId: SETTLEMENT,
          },
        }),
      ],
    });
    expect(result.claimSkeleton[0]?.scopeType).toBe(ThreatScope.SETTLEMENT);
    expect(result.claimSkeleton[0]?.locationPlaceholder).toBe('SETTLEMENT_1_1');
    expect(result.locationPlaceholders).toMatchObject({
      SETTLEMENT_1_1: {
        regionId: SETTLEMENT,
        provenance: ClaimLocationSource.CURRENT,
        mentionText: 'Calderwick',
        replyRawMessageId: null,
        replyDepth: null,
      },
    });
  });

  it('builds STATE and COMMUNITY scopes for single-claim messages', () => {
    const stateText = 'Alert across the state';
    const stateResult = canonicalizer.canonicalize({
      text: stateText,
      mentions: [span(stateText, 'the state', STATE)],
      claims: [
        claim({
          location: {
            countryId: null,
            stateId: STATE,
            communityId: null,
            settlementId: null,
          },
        }),
      ],
    });
    expect(stateResult.claimSkeleton[0]?.scopeType).toBe(ThreatScope.STATE);
    expect(stateResult.claimSkeleton[0]?.locationPlaceholder).toBe('STATE_1');

    const communityText = 'Alert in the community';
    const communityResult = canonicalizer.canonicalize({
      text: communityText,
      mentions: [span(communityText, 'the community', COMMUNITY)],
      claims: [
        claim({
          location: {
            countryId: null,
            stateId: STATE,
            communityId: COMMUNITY,
            settlementId: null,
          },
        }),
      ],
    });
    expect(communityResult.claimSkeleton[0]?.scopeType).toBe(
      ThreatScope.COMMUNITY,
    );
    expect(Object.keys(communityResult.locationPlaceholders)).toEqual([
      'COMMUNITY_1_1',
    ]);
  });

  it('keeps multi-claim placeholders independent of hierarchy walk order', () => {
    const text = 'High winds in Port Aldin. Flood heading to Havenford';
    const result = canonicalizer.canonicalize({
      text,
      mentions: [
        span(text, 'Port Aldin', PORT_ALDIN),
        span(text, 'Havenford', HAVENFORD),
      ],
      claims: [
        claim({
          index: 0,
          location: {
            countryId: null,
            stateId: STATE,
            communityId: PORT_ALDIN,
            settlementId: null,
          },
        }),
        claim({
          index: 1,
          threatType: ThreatType.FLOOD,
          location: {
            countryId: null,
            stateId: STATE,
            communityId: HAVENFORD,
            settlementId: null,
          },
        }),
      ],
    });
    expect(
      result.claimSkeleton.map((item) => item.locationPlaceholder),
    ).toEqual(['COMMUNITY_1_1', 'COMMUNITY_2_1']);
    const standalone = buildClaimSkeleton(
      result.claimSkeleton.map((_, index) =>
        claim({
          index,
          location: {
            countryId: null,
            stateId: STATE,
            communityId: index === 0 ? PORT_ALDIN : HAVENFORD,
            settlementId: null,
          },
        }),
      ),
      result.locationPlaceholders,
    );
    expect(standalone.locationPlaceholders.COMMUNITY_1_1).toMatchObject({
      regionId: PORT_ALDIN,
      provenance: ClaimLocationSource.CURRENT,
      mentionText: 'Port Aldin',
      replyRawMessageId: null,
      replyDepth: null,
    });
    expect(JSON.stringify(standalone.claimSkeleton)).not.toContain(STATE);
  });

  it('does not add unused placeholders from reply-derived claim regions', () => {
    const text = 'Another one, same place';
    const result = canonicalizer.canonicalize({
      text,
      mentions: [],
      claims: [
        claim({
          locationSource: ClaimLocationSource.REPLY,
          location: {
            countryId: null,
            stateId: null,
            communityId: PORT_ALDIN,
            settlementId: null,
          },
        }),
      ],
    });
    expect(result.locationPlaceholders).toEqual({});
    expect(result.claimSkeleton[0]?.locationPlaceholder).toBeNull();
  });

  it('uses one global mapping for current + reply chain', () => {
    const current = 'another one, same place';
    const reply = 'storm cell heading to port aldin';
    const result = canonicalizer.canonicalizeContext({
      currentText: current,
      currentMentions: [],
      replies: [
        {
          text: reply,
          mentions: [span(reply, 'port aldin', PORT_ALDIN)],
          rawMessageId: 'raw-parent',
          depth: 1,
        },
      ],
      claims: [
        claim({
          locationSource: ClaimLocationSource.REPLY,
          contextRelation: ClaimContextRelation.CONTINUATION,
          location: {
            countryId: null,
            stateId: null,
            communityId: PORT_ALDIN,
            settlementId: null,
          },
        }),
      ],
    });
    expect(result.currentCanonicalText).toBe(current);
    expect(result.replyItems[0]?.canonicalText).toBe(
      'storm cell heading to COMMUNITY_1_1',
    );
    expect(result.locationPlaceholders.COMMUNITY_1_1).toMatchObject({
      regionId: PORT_ALDIN,
      provenance: ClaimLocationSource.REPLY,
      mentionText: 'port aldin',
      rawMessageId: 'raw-parent',
      replyRawMessageId: 'raw-parent',
      replyDepth: 1,
    });
    expect(result.claimSkeleton[0]?.locationPlaceholder).toBe('COMMUNITY_1_1');
    expect(JSON.parse(result.contextRepresentation)).toEqual({
      current: current,
      replies: [{ depth: 1, text: 'storm cell heading to COMMUNITY_1_1' }],
    });
  });

  it('does not pick regionIds[0] for an ambiguous reply mention', () => {
    const reply = 'high winds toward wrenfield';
    const result = canonicalizer.canonicalizeContext({
      currentText: 'still there',
      currentMentions: [],
      replies: [
        {
          text: reply,
          mentions: [
            {
              start: reply.indexOf('wrenfield'),
              end: reply.indexOf('wrenfield') + 'wrenfield'.length,
              text: 'wrenfield',
              regionId: null,
              unresolved: true,
              candidateGroup: [
                { regionId: PORT_ALDIN, regionType: 'COMMUNITY' },
                { regionId: HAVENFORD, regionType: 'COMMUNITY' },
              ],
            },
          ],
          rawMessageId: 'raw-ambig',
          depth: 1,
        },
      ],
    });
    expect(result.locationPlaceholders.UNRESOLVED_1?.regionId).toBeNull();
    expect(result.locationPlaceholders.UNRESOLVED_1?.unresolved).toBe(true);
    expect(
      result.locationPlaceholders.UNRESOLVED_1?.candidateGroup,
    ).toHaveLength(2);
  });

  it('keeps one placeholder and both CURRENT and REPLY occurrences for the same city', () => {
    const current = 'Still heading to Port Aldin';
    const parent = 'Storm cell heading to Port Aldin';
    const result = canonicalizer.canonicalizeContext({
      currentText: current,
      currentMentions: [span(current, 'Port Aldin', PORT_ALDIN)],
      currentRawMessageId: 'raw-child',
      replies: [
        {
          text: parent,
          mentions: [span(parent, 'Port Aldin', PORT_ALDIN)],
          rawMessageId: 'raw-parent',
          depth: 1,
        },
      ],
    });
    expect(Object.keys(result.locationPlaceholders)).toEqual(['COMMUNITY_1_1']);
    const occurrences = occurrencesOf(
      result.locationPlaceholders.COMMUNITY_1_1,
    );
    expect(occurrences).toHaveLength(2);
    expect(occurrences.map((item) => item.provenance)).toEqual([
      ClaimLocationSource.CURRENT,
      ClaimLocationSource.REPLY,
    ]);
    expect(occurrences[0]).toMatchObject({
      mentionText: 'Port Aldin',
      start: current.indexOf('Port Aldin'),
      end: current.indexOf('Port Aldin') + 'Port Aldin'.length,
      rawMessageId: 'raw-child',
    });
    expect(occurrences[1]).toMatchObject({
      mentionText: 'Port Aldin',
      start: parent.indexOf('Port Aldin'),
      end: parent.indexOf('Port Aldin') + 'Port Aldin'.length,
      rawMessageId: 'raw-parent',
      replyDepth: 1,
    });
  });

  it('keeps both offsets when the current message names the same place twice', () => {
    const text = 'Port Aldin and again Port Aldin';
    const first = span(text, 'Port Aldin', PORT_ALDIN);
    const secondStart = text.lastIndexOf('Port Aldin');
    const result = canonicalizer.canonicalize({
      text,
      mentions: [
        first,
        {
          start: secondStart,
          end: secondStart + 'Port Aldin'.length,
          text: 'Port Aldin',
          regionId: PORT_ALDIN,
          geo: GEO[PORT_ALDIN],
        },
      ],
    });
    expect(Object.keys(result.locationPlaceholders)).toEqual(['COMMUNITY_1_1']);
    const occurrences = occurrencesOf(
      result.locationPlaceholders.COMMUNITY_1_1,
    );
    expect(occurrences.map((item) => item.start)).toEqual([
      first.start,
      secondStart,
    ]);
  });

  it('treats singular mention fields without occurrences as one occurrence', () => {
    expect(
      occurrencesOf({
        regionId: PORT_ALDIN,
        mentionText: 'port aldin',
        start: 9,
        end: 19,
        provenance: ClaimLocationSource.REPLY,
        rawMessageId: 'raw-parent',
        replyDepth: 1,
      }),
    ).toEqual([
      {
        mentionText: 'port aldin',
        start: 9,
        end: 19,
        provenance: ClaimLocationSource.REPLY,
        rawMessageId: 'raw-parent',
        replyDepth: 1,
      },
    ]);
  });
});
