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
import type { ClaimSkeletonItem } from './claim-skeleton';
import { geoUsagePattern } from './geo-usage-pattern';
import {
  RagTextCanonicalizer,
  type CanonicalLocationSpan,
} from './rag-text-canonicalizer';
import {
  TEST_GEO_COUNTRY,
  geoOf,
  inStateGeo,
  stateGeo,
} from './dataset/fixtures/placeholder-geo';

function span(
  text: string,
  fragment: string,
  regionId: string,
  geo: CanonicalLocationSpan['geo'],
): CanonicalLocationSpan {
  const start = text.indexOf(fragment);
  return { start, end: start + fragment.length, text: fragment, regionId, geo };
}

function item(
  placeholder: string,
  source = ClaimLocationSource.CURRENT,
): ClaimSkeletonItem {
  return {
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    role: LocationMentionRole.TARGET,
    scopeType: ThreatScope.COMMUNITY,
    movementDirection: null,
    infoHorizon: null,
    locationSource: source,
    contextRelation: ClaimContextRelation.NONE,
    locationPlaceholder: placeholder,
  };
}

const TEXT =
  'Southport: storm cell heading toward Bayside. Northfield: Wrenfield. Arcadia.';

function mapping() {
  return new RagTextCanonicalizer().canonicalizeContext({
    currentText: TEXT,
    currentMentions: [
      span(TEXT, 'Southport', 's-southport', stateGeo('s-southport')),
      span(TEXT, 'Bayside', 'c-bayside', inStateGeo('s-southport')),
      span(TEXT, 'Northfield', 's-northfield', stateGeo('s-northfield')),
      span(TEXT, 'Wrenfield', 'c-wrenfield', inStateGeo('s-northfield')),
      span(
        TEXT,
        'Arcadia',
        TEST_GEO_COUNTRY,
        geoOf(TEST_GEO_COUNTRY, RegionType.COUNTRY, []),
      ),
    ],
    currentRawMessageId: 'raw-1',
  }).locationPlaceholders;
}

describe('geoUsagePattern', () => {
  it('lists placeholders, their use by the skeleton and occurrence provenance', () => {
    const pattern = geoUsagePattern({
      claimSkeleton: [item('COMMUNITY_1_1'), item('COMMUNITY_2_1')],
      locationPlaceholders: mapping(),
    });

    expect(pattern.placeholders).toEqual([
      expect.objectContaining({
        key: 'COMMUNITY_1_1',
        referenced: true,
        referencedBy: [ClaimLocationSource.CURRENT],
        stateGroup: 1,
      }),
      expect.objectContaining({
        key: 'COMMUNITY_2_1',
        referenced: true,
        stateGroup: 2,
      }),
      expect.objectContaining({
        key: 'COUNTRY_1',
        referenced: false,
        regionType: RegionType.COUNTRY,
        stateGroup: null,
      }),
      expect.objectContaining({
        key: 'STATE_1',
        referenced: false,
        occurrenceProvenance: [ClaimLocationSource.CURRENT],
      }),
      expect.objectContaining({ key: 'STATE_2', referenced: false }),
    ]);
  });

  it('relations only inside one state group; a COUNTRY is never an ancestor', () => {
    const pattern = geoUsagePattern({
      claimSkeleton: [],
      locationPlaceholders: mapping(),
    });

    expect(pattern.relations).toEqual([
      { ancestor: 'STATE_1', descendant: 'COMMUNITY_1_1' },
      { ancestor: 'STATE_2', descendant: 'COMMUNITY_2_1' },
    ]);
  });

  it('a state and a community of another group are not related (source geo error stays visible)', () => {
    const text = 'Eastmarch: Granitefall';
    const placeholders = new RagTextCanonicalizer().canonicalizeContext({
      currentText: text,
      currentMentions: [
        span(text, 'Eastmarch', 's-eastmarch', stateGeo('s-eastmarch')),
        span(text, 'Granitefall', 'c-granitefall', inStateGeo('s-highmoor')),
      ],
    }).locationPlaceholders;

    expect(Object.keys(placeholders).sort()).toEqual([
      'COMMUNITY_2_1',
      'STATE_1',
    ]);
    expect(
      geoUsagePattern({ claimSkeleton: [], locationPlaceholders: placeholders })
        .relations,
    ).toEqual([]);
  });

  it('two states Arcadia City and Lakeshire are unrelated', () => {
    const text = 'Arcadia City and Lakeshire';
    const placeholders = new RagTextCanonicalizer().canonicalizeContext({
      currentText: text,
      currentMentions: [
        span(
          text,
          'Arcadia City',
          's-arcadia-city',
          stateGeo('s-arcadia-city'),
        ),
        span(text, 'Lakeshire', 's-lakeshire', stateGeo('s-lakeshire')),
      ],
    }).locationPlaceholders;

    expect(
      geoUsagePattern({ claimSkeleton: [], locationPlaceholders: placeholders })
        .relations,
    ).toEqual([]);
  });

  it('is deterministic and does not mutate its input', () => {
    const placeholders = mapping();
    const before = JSON.stringify(placeholders);
    const skeleton = [item('COMMUNITY_1_1')];

    expect(
      geoUsagePattern({
        claimSkeleton: skeleton,
        locationPlaceholders: placeholders,
      }),
    ).toEqual(
      geoUsagePattern({
        claimSkeleton: skeleton,
        locationPlaceholders: placeholders,
      }),
    );
    expect(JSON.stringify(placeholders)).toBe(before);
  });
});
