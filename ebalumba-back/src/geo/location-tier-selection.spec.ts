import { AliasKind, SeedOrigin, RegionType } from '../common/enums';
import { LocationAlias } from './entities/location-alias.entity';
import { Region } from './entities/region.entity';
import {
  buildLocationAliasIndex,
  IndexedLocationPhrase,
} from './location-alias-index';
import {
  locationTierOf,
  qualifyingStates,
  selectLocationByTier,
} from './location-tier-selection';

function region(
  id: string,
  type: RegionType,
  parentId: string | null,
  name = id,
): Region {
  return {
    id,
    name,
    type,
    parentId,
    code: id,
    officialRegionCode: null,
    districtName: null,
    threatCoverageParentId: null,
    geometry: null,
    center: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function settlement(
  phrase: string,
  regionId: string,
  settlementPlaceType: string | null,
  isCommunityCenter: boolean | null,
): LocationAlias {
  return {
    id: `${phrase}-${regionId}`,
    phrase,
    normalizedPhrase: phrase,
    kind: AliasKind.SETTLEMENT,
    regionId,
    region: undefined as never,
    scopeStateName: null,
    scopeDistrictName: null,
    scopeSourceId: null,
    settlementPlaceType,
    isCommunityCenter,
    confidence: 0.96,
    source: SeedOrigin.SEED,
    createdAt: new Date(),
    lastSeenAt: null,
    updatedAt: new Date(),
  };
}

const REGIONS = [
  region('arcadia', RegionType.COUNTRY, null, 'Arcadia'),
  region('eastmarch', RegionType.STATE, 'arcadia', 'Eastmarch'),
  region('westhaven', RegionType.STATE, 'arcadia', 'Westhaven'),
  region('lakeshire', RegionType.STATE, 'arcadia', 'Lakeshire'),
  region('arcadia-city', RegionType.STATE, 'arcadia', 'Arcadia City'),
  region('highmoor', RegionType.STATE, 'arcadia', 'Highmoor'),
  region('northfield', RegionType.STATE, 'arcadia', 'Northfield'),
  region('southport', RegionType.STATE, 'arcadia', 'Southport'),
  region('community-oakridge', RegionType.COMMUNITY, 'eastmarch'),
  region('community-marchfield', RegionType.COMMUNITY, 'eastmarch'),
  region('community-copperton', RegionType.COMMUNITY, 'eastmarch'),
  region('community-elmstead', RegionType.COMMUNITY, 'westhaven'),
  region('community-willowbank', RegionType.COMMUNITY, 'lakeshire'),
  region('community-reedmoor', RegionType.COMMUNITY, 'lakeshire'),
  region('community-mirrorlake', RegionType.COMMUNITY, 'lakeshire'),
  region('community-cairnhill', RegionType.COMMUNITY, 'highmoor'),
  region('community-riverton', RegionType.COMMUNITY, 'northfield'),
  region('community-southdown', RegionType.COMMUNITY, 'southport'),
  region('community-seabrook', RegionType.COMMUNITY, 'westhaven'),
  region('community-ashford-west', RegionType.COMMUNITY, 'westhaven'),
  region('community-ashford-east', RegionType.COMMUNITY, 'eastmarch'),
  region('community-clayton', RegionType.COMMUNITY, 'southport'),
  region('community-stonebridge', RegionType.COMMUNITY, 'northfield'),
  region('community-fairhaven', RegionType.COMMUNITY, 'southport'),
  region('community-havenford', RegionType.COMMUNITY, 'westhaven'),
  region('community-havenford-moor', RegionType.COMMUNITY, 'highmoor'),
  region('community-lindenford-east', RegionType.COMMUNITY, 'lakeshire'),
  region('community-lindenford-west', RegionType.COMMUNITY, 'lakeshire'),
];

const ALIASES = [
  settlement('oakridge', 'community-oakridge', 'city', true),
  settlement('oakridge', 'community-marchfield', 'village', false),
  settlement('oakridge', 'community-copperton', 'village', false),
  settlement('oakridge', 'community-elmstead', 'hamlet', false),
  settlement('willowbank', 'community-willowbank', 'town', true),
  settlement('willowbank', 'community-reedmoor', 'village', false),
  settlement('willowbank', 'community-mirrorlake', 'village', false),
  settlement('willowbank', 'community-cairnhill', 'village', false),
  settlement('riverton', 'community-riverton', 'town', true),
  settlement('riverton', 'community-southdown', 'village', false),
  settlement('arcadia city', 'community-seabrook', 'hamlet', false),
  settlement('ashford', 'community-ashford-west', 'town', true),
  settlement('ashford', 'community-ashford-east', 'town', true),
  settlement('clayton', 'community-clayton', 'village', true),
  settlement('millbrook', 'community-stonebridge', 'village', false),
  settlement('millbrook', 'community-fairhaven', 'village', false),
  settlement('ravensworth', 'community-fairhaven', 'village', false),
  settlement('havenford', 'community-havenford', 'city', true),
  settlement('havenford', 'community-havenford-moor', 'town', true),
  settlement('lindenford', 'community-lindenford-east', 'village', true),
  settlement('lindenford', 'community-lindenford-west', 'town', true),
];

const INDEX = buildLocationAliasIndex(ALIASES, REGIONS);

function candidatesFor(phrase: string): IndexedLocationPhrase[] {
  return [...INDEX.byFirstToken.values()]
    .flat()
    .filter((item) => item.normalizedPhrase === phrase);
}

function select(
  phrase: string,
  mentionedStateIds: string[] = [],
  defaultStateId: string | null = null,
) {
  return selectLocationByTier(candidatesFor(phrase), {
    mentionedStateIds,
    defaultStateId,
  });
}

function resolvedRegion(result: ReturnType<typeof select>): string | null {
  return result.status === 'RESOLVED' ? result.candidate.region.id : null;
}

describe('locationTierOf', () => {
  it('ranks states, region names and city/town centers first', () => {
    const tiers = new Map(
      [...candidatesFor('oakridge'), ...candidatesFor('arcadia city')].map(
        (item) => [item.region.id, locationTierOf(item)],
      ),
    );
    expect(tiers.get('community-oakridge')).toBe(1);
    expect(tiers.get('arcadia-city')).toBe(1);
    expect(tiers.get('community-marchfield')).toBe(4);
    expect(tiers.get('community-seabrook')).toBe(4);
  });

  it('ranks a non-center town second and a village center third', () => {
    const town = candidatesFor('ashford')[0];
    expect(
      locationTierOf({
        ...town,
        alias: { ...town.alias!, isCommunityCenter: false },
      }),
    ).toBe(2);
    expect(locationTierOf(candidatesFor('clayton')[0])).toBe(3);
  });

  it('puts an alias without settlement metadata last', () => {
    const village = candidatesFor('riverton').find(
      (item) => item.region.id === 'community-southdown',
    )!;
    expect(
      locationTierOf({
        ...village,
        alias: {
          ...village.alias!,
          settlementPlaceType: null,
          isCommunityCenter: null,
        },
      }),
    ).toBe(4);
  });
});

describe('selectLocationByTier', () => {
  it('resolves "Oakridge (Eastmarch)" to the city among in-state villages', () => {
    const result = select('oakridge', ['eastmarch']);
    expect(resolvedRegion(result)).toBe('community-oakridge');
    expect(result.status === 'RESOLVED' && result.tier).toBe(1);
  });

  it('resolves "Willowbank (Lakeshire)" to the town', () => {
    expect(resolvedRegion(select('willowbank', ['lakeshire']))).toBe(
      'community-willowbank',
    );
  });

  it('resolves "Riverton" without a state mention to the town', () => {
    expect(resolvedRegion(select('riverton'))).toBe('community-riverton');
  });

  it('resolves "Arcadia City" to the state over the hamlet namesake', () => {
    expect(resolvedRegion(select('arcadia city'))).toBe('arcadia-city');
  });

  it('keeps the state "Arcadia City" under the header of another state', () => {
    expect(resolvedRegion(select('arcadia city', ['lakeshire']))).toBe(
      'arcadia-city',
    );
    expect(resolvedRegion(select('arcadia city', [], 'westhaven'))).toBe(
      'arcadia-city',
    );
  });

  it('narrows by the mentioned state before choosing a tier', () => {
    const result = select('willowbank', ['highmoor']);
    expect(resolvedRegion(result)).toBe('community-cairnhill');
    expect(result.status === 'RESOLVED' && result.tier).toBe(4);
  });

  it('prefers the text over the source default state', () => {
    expect(
      resolvedRegion(select('willowbank', ['highmoor'], 'lakeshire')),
    ).toBe('community-cairnhill');
  });

  it('narrows by the default state softly', () => {
    expect(resolvedRegion(select('willowbank', [], 'highmoor'))).toBe(
      'community-willowbank',
    );
    expect(resolvedRegion(select('millbrook', [], 'southport'))).toBe(
      'community-fairhaven',
    );
    expect(resolvedRegion(select('riverton', [], 'westhaven'))).toBe(
      'community-riverton',
    );
  });

  it('keeps two towns of one tier ambiguous without falling through', () => {
    const result = select('ashford');
    expect(result.status).toBe('AMBIGUOUS');
    expect(result.status === 'AMBIGUOUS' && result.tier).toBe(1);
    expect(
      result.status === 'AMBIGUOUS' &&
        result.candidates.map((item) => item.region.id).sort(),
    ).toEqual(['community-ashford-east', 'community-ashford-west']);
  });

  it('resolves a village without a senior namesake as before', () => {
    expect(resolvedRegion(select('ravensworth'))).toBe('community-fairhaven');
  });

  it('keeps two plain villages ambiguous', () => {
    const result = select('millbrook');
    expect(result.status).toBe('AMBIGUOUS');
    expect(result.status === 'AMBIGUOUS' && result.tier).toBe(4);
  });

  it('gives no candidate when the mentioned state has none', () => {
    expect(select('riverton', ['lakeshire'])).toEqual({
      status: 'NO_CANDIDATE',
      reason: 'NONE_IN_MENTIONED_STATE',
    });
    expect(
      selectLocationByTier([], { mentionedStateIds: [], defaultStateId: null }),
    ).toEqual({ status: 'NO_CANDIDATE', reason: 'NO_CANDIDATES' });
  });

  it('counts one region found by two phrases once, with its best tier', () => {
    const town = candidatesFor('riverton').find(
      (item) => item.region.id === 'community-riverton',
    )!;
    const duplicate = {
      ...town,
      alias: {
        ...town.alias!,
        settlementPlaceType: 'village',
        isCommunityCenter: false,
      },
    };
    const result = selectLocationByTier([duplicate, town], {
      mentionedStateIds: ['northfield'],
      defaultStateId: null,
    });
    expect(result.status === 'RESOLVED' && result.tier).toBe(1);
  });
});

describe('qualifyingStates', () => {
  const mention = (text: string, phrase: string) => {
    const start = text.indexOf(phrase);
    return { start, end: start + phrase.length };
  };
  const state = (text: string, phrase: string, stateId: string) => ({
    ...mention(text, phrase),
    stateId,
  });

  it('takes a bracket state right after the mention', () => {
    const text = '🌪 willowbank (lakeshire state)';
    expect(
      qualifyingStates(text, mention(text, 'willowbank'), [
        state(text, 'lakeshire state', 'lakeshire'),
      ]),
    ).toEqual({ bracketStateIds: ['lakeshire'], headerStateIds: [] });
  });

  it('takes the nearest header line before the mention', () => {
    const text =
      'lakeshire:\nstorm cell over willowbank\nsouthport -\nhail over riverton';
    const states = [
      state(text, 'lakeshire', 'lakeshire'),
      state(text, 'southport', 'southport'),
    ];
    expect(qualifyingStates(text, mention(text, 'willowbank'), states)).toEqual(
      {
        bracketStateIds: [],
        headerStateIds: ['lakeshire'],
      },
    );
    expect(
      qualifyingStates(text, mention(text, 'riverton'), states).headerStateIds,
    ).toEqual(['southport']);
  });

  it('ignores states that are other targets of the message', () => {
    const empty = { bracketStateIds: [], headerStateIds: [] };
    const text =
      'storm cell over oakridge / tornado heading toward arcadia city';
    expect(
      qualifyingStates(text, mention(text, 'oakridge'), [
        state(text, 'arcadia city', 'arcadia-city'),
      ]),
    ).toEqual(empty);
    const target = 'storm cell moving to lakeshire via willowbank';
    expect(
      qualifyingStates(target, mention(target, 'willowbank'), [
        state(target, 'lakeshire', 'lakeshire'),
      ]),
    ).toEqual(empty);
  });
});

describe('selectLocationByTier decisions after the audit', () => {
  function withHeader(phrase: string, headerStateIds: string[]) {
    return selectLocationByTier(candidatesFor(phrase), {
      mentionedStateIds: [],
      headerStateIds,
      defaultStateId: null,
    });
  }

  it('keeps tier-1 candidates of other states under a header without its own', () => {
    // `Lakeshire: / storm cell from Riverton`: Riverton is in Northfield.
    expect(resolvedRegion(withHeader('riverton', ['lakeshire']))).toBe(
      'community-riverton',
    );
  });

  it('lets the header state win with its own lower-tier candidate when no tier 1 exists elsewhere', () => {
    expect(resolvedRegion(withHeader('millbrook', ['northfield']))).toBe(
      'community-stonebridge',
    );
  });

  it('lets the header state win with its own tier-1 candidate', () => {
    expect(resolvedRegion(withHeader('ashford', ['westhaven']))).toBe(
      'community-ashford-west',
    );
  });

  it('ranks a city above a town inside tier 1', () => {
    expect(resolvedRegion(select('havenford'))).toBe('community-havenford');
  });

  it('keeps two community centers of one name in one state ambiguous', () => {
    const result = select('lindenford', ['lakeshire']);
    expect(result.status).toBe('AMBIGUOUS');
    expect(
      result.status === 'AMBIGUOUS' &&
        result.candidates.map((item) => item.region.id).sort(),
    ).toEqual(['community-lindenford-east', 'community-lindenford-west']);
  });
});
