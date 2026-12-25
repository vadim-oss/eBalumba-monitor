import { LocationMentionRole, RegionType } from '../common/enums';
import type { LocationResolutionSelection } from '../processing/location-resolution';
import { DistrictLookupRegion, claimDistrictId } from './signal-district';

const NORTHFIELD = 'state-northfield';
const NORTHGATE = 'district-northgate';
const FROSTVALE = 'district-frostvale';

const regionsById = new Map<string, DistrictLookupRegion>([
  [NORTHFIELD, { id: NORTHFIELD, type: RegionType.STATE, parentId: 'arcadia' }],
  [
    NORTHGATE,
    { id: NORTHGATE, type: RegionType.DISTRICT, parentId: NORTHFIELD },
  ],
  [
    FROSTVALE,
    { id: FROSTVALE, type: RegionType.DISTRICT, parentId: NORTHFIELD },
  ],
  [
    'community-riverton',
    {
      id: 'community-riverton',
      type: RegionType.COMMUNITY,
      parentId: NORTHFIELD,
      districtId: 'district-birchwood',
    },
  ],
]);

function selection(
  regionId: string,
  phrase: string,
): LocationResolutionSelection {
  return {
    aliasId: null,
    phrase,
    kind: 'COLLOQUIAL',
    regionId,
    regionCode: null,
  };
}

function claim(input: {
  stateId?: string | null;
  communityId?: string | null;
  mention: string | null;
}) {
  return {
    location: {
      countryId: 'arcadia',
      stateId: input.stateId ?? null,
      communityId: input.communityId ?? null,
      settlementId: null,
    },
    locationMention: {
      text: input.mention,
      start: 0,
      end: input.mention?.length ?? 0,
      role: LocationMentionRole.TARGET,
    },
  };
}

// `Northgate District and Frostvale District (Northfield state)`: one claim per district.
const SELECTED = [
  selection(NORTHGATE, 'northgate district'),
  selection(FROSTVALE, 'frostvale district'),
];

describe('claimDistrictId', () => {
  it('gives each district claim its own district', () => {
    expect(
      claimDistrictId({
        claim: claim({ stateId: NORTHFIELD, mention: 'Northgate  District' }),
        selected: SELECTED,
        regionsById,
      }),
    ).toBe(NORTHGATE);
    expect(
      claimDistrictId({
        claim: claim({ stateId: NORTHFIELD, mention: 'frostvale district' }),
        selected: SELECTED,
        regionsById,
      }),
    ).toBe(FROSTVALE);
  });

  it('gives a state claim no district even when the message names one', () => {
    expect(
      claimDistrictId({
        claim: claim({ stateId: NORTHFIELD, mention: 'northfield state' }),
        selected: SELECTED,
        regionsById,
      }),
    ).toBeNull();
    expect(
      claimDistrictId({
        claim: claim({ stateId: NORTHFIELD, mention: null }),
        selected: SELECTED,
        regionsById,
      }),
    ).toBeNull();
  });

  it('ignores a district of another state', () => {
    expect(
      claimDistrictId({
        claim: claim({ stateId: 'state-other', mention: 'northgate district' }),
        selected: SELECTED,
        regionsById,
      }),
    ).toBeNull();
  });

  it('gives a community claim the district of its community', () => {
    expect(
      claimDistrictId({
        claim: claim({
          stateId: NORTHFIELD,
          communityId: 'community-riverton',
          mention: 'Riverton',
        }),
        selected: SELECTED,
        regionsById,
      }),
    ).toBe('district-birchwood');
  });
});
