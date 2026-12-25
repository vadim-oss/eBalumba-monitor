import { AliasKind } from '../../common/enums';
import { RegionType } from '../../common/enums';
import { LocationAlias } from '../../geo/entities/location-alias.entity';
import { Region } from '../../geo/entities/region.entity';
import {
  buildLocationAliasIndex,
  disambiguateLocationAliases,
  matchLocationAliases,
} from '../../geo/location-alias-index';
import { dropCoveredLocationMatches } from '../../geo/drop-covered-location-matches';
import {
  normalizeAliasPhrase,
  phraseMatchesText,
} from '../../geo/location-alias-phrase';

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
    source: undefined as never,
    createdAt: new Date(),
    lastSeenAt: null,
    updatedAt: new Date(),
    ...overrides,
  };
}

const westhavenState = region({
  id: 'state-westhaven',
  type: RegionType.STATE,
  name: 'Westhaven',
});
const highmoorState = region({
  id: 'state-highmoor',
  type: RegionType.STATE,
  name: 'Highmoor',
});
const westmoor = region({
  id: 'community-westmoor',
  code: 'WESTMOOR',
  name: 'Westmoor',
  parentId: westhavenState.id,
  districtName: 'Havenford District',
});
const cairnhill = region({
  id: 'community-cairnhill',
  code: 'CAIRNHILL',
  name: 'Cairnhill',
  parentId: highmoorState.id,
  districtName: 'Cairnhill District',
});

describe('location alias lookup', () => {
  const index = buildLocationAliasIndex(
    [
      alias({ id: 'a-westmoor', regionId: westmoor.id }),
      alias({ id: 'a-cairnhill', regionId: cairnhill.id }),
    ],
    [westhavenState, highmoorState, westmoor, cairnhill],
  );

  it('does not match a phrase inside another word', () => {
    expect(phraseMatchesText('upmillbrook today', 'millbrook')).toBe(false);
    expect(phraseMatchesText('millbrook today', 'millbrook')).toBe(true);
    expect(matchLocationAliases(index, 'upmillbrook')).toEqual([]);
  });

  it('does not assign every region when the same name is ambiguous', () => {
    const matches = matchLocationAliases(index, 'millbrook');
    const { resolved, ambiguous } = disambiguateLocationAliases({
      matches,
      normalizedText: normalizeAliasPhrase('Millbrook'),
      defaultStateId: null,
      sourceId: null,
    });
    expect(resolved).toEqual([]);
    expect(ambiguous.map((item) => item.region.id).sort()).toEqual(
      [westmoor.id, cairnhill.id].sort(),
    );
  });

  it('uses the source default state when the text has no region', () => {
    const matches = matchLocationAliases(index, 'millbrook');
    const { resolved } = disambiguateLocationAliases({
      matches,
      normalizedText: 'millbrook',
      defaultStateId: westhavenState.id,
      sourceId: 'src-westhaven',
    });
    expect(resolved).toHaveLength(1);
    expect(resolved[0]?.region.id).toBe(westmoor.id);
  });

  it('uses the state named in the text or its district', () => {
    for (const [text, expected] of [
      ['Hail in Millbrook, Highmoor', cairnhill.id],
      ['Hail in Millbrook (Havenford District)', westmoor.id],
    ]) {
      const haystack = normalizeAliasPhrase(text);
      const { resolved } = disambiguateLocationAliases({
        matches: matchLocationAliases(index, haystack),
        normalizedText: haystack,
        defaultStateId: null,
        sourceId: null,
      });
      expect(
        resolved
          .filter((item) => item.region.type === RegionType.COMMUNITY)
          .map((item) => item.region.id),
      ).toEqual([expected]);
    }
  });

  it('uses a STATE alias in the same message as trusted state context', () => {
    const lakeshire = region({
      id: 'state-lakeshire',
      type: RegionType.STATE,
      name: 'Lakeshire',
    });
    const reedmoorLakeshire = region({
      id: 'community-reedmoor-lakeshire',
      type: RegionType.COMMUNITY,
      name: 'Reedmoor',
      parentId: lakeshire.id,
    });
    const reedmoorOther = region({
      id: 'community-reedmoor-other',
      type: RegionType.COMMUNITY,
      name: 'Reedmoor Fields',
      parentId: westhavenState.id,
    });
    const index = buildLocationAliasIndex(
      [
        alias({
          id: 'a-lakes',
          phrase: 'the lakes',
          normalizedPhrase: 'the lakes',
          regionId: lakeshire.id,
        }),
        alias({
          id: 'a-reed-lakeshire',
          phrase: 'reedmoor',
          normalizedPhrase: 'reedmoor',
          regionId: reedmoorLakeshire.id,
        }),
        alias({
          id: 'a-reed-other',
          phrase: 'reedmoor',
          normalizedPhrase: 'reedmoor',
          regionId: reedmoorOther.id,
        }),
      ],
      [lakeshire, westhavenState, reedmoorLakeshire, reedmoorOther],
    );
    const haystack = normalizeAliasPhrase(
      'The Lakes. Hail reported near Reedmoor',
    );
    const { resolved, ambiguous } = disambiguateLocationAliases({
      matches: matchLocationAliases(index, haystack),
      normalizedText: haystack,
      defaultStateId: null,
      sourceId: null,
    });
    expect(ambiguous).toEqual([]);
    expect(
      resolved
        .filter((item) => item.region.type === RegionType.COMMUNITY)
        .map((item) => item.region.id),
    ).toEqual([reedmoorLakeshire.id]);
  });
});

describe('dropCoveredLocationMatches', () => {
  const lakeshire = region({
    id: 'state-lakeshire',
    type: RegionType.STATE,
    name: 'Lakeshire',
  });
  const kestrelPoint = region({
    id: 'community-kestrel-point',
    name: 'Kestrel Point',
    parentId: lakeshire.id,
  });
  const kestrelOther = region({
    id: 'community-kestrel-other',
    name: 'Other community',
    parentId: westhavenState.id,
  });
  const index = buildLocationAliasIndex(
    [
      alias({
        id: 'a-full',
        phrase: 'kestrel point',
        normalizedPhrase: 'kestrel point',
        regionId: kestrelPoint.id,
      }),
      alias({
        id: 'a-short-point',
        phrase: 'kestrel',
        normalizedPhrase: 'kestrel',
        regionId: kestrelPoint.id,
      }),
      alias({
        id: 'a-short-other',
        phrase: 'kestrel',
        normalizedPhrase: 'kestrel',
        regionId: kestrelOther.id,
      }),
    ],
    [lakeshire, westhavenState, kestrelPoint, kestrelOther],
  );

  function lookup(text: string) {
    const haystack = normalizeAliasPhrase(text);
    return disambiguateLocationAliases({
      matches: dropCoveredLocationMatches(
        haystack,
        matchLocationAliases(index, haystack),
      ),
      normalizedText: haystack,
      defaultStateId: null,
      sourceId: null,
    });
  }

  it('does not send covered "kestrel" to ambiguity when "kestrel point" matched', () => {
    const { resolved, ambiguous } = lookup('Storm surge at Kestrel Point');
    expect(ambiguous.map((item) => item.normalizedPhrase)).not.toContain(
      'kestrel',
    );
    expect(resolved.map((item) => item.region.id)).toEqual([kestrelPoint.id]);
  });

  it('keeps standalone "kestrel" when it is not covered by a longer alias', () => {
    const { resolved, ambiguous } = lookup('Storm surge at Kestrel');
    expect(resolved).toEqual([]);
    expect(ambiguous.map((item) => item.region.id).sort()).toEqual(
      [kestrelOther.id, kestrelPoint.id].sort(),
    );
  });
});
