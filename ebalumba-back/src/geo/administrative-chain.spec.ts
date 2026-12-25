import { RegionType } from '../common/enums';
import {
  administrativeChain,
  type AdministrativeRegionLink,
} from './administrative-chain';
import {
  CHARACTERIZATION_COMMUNITY_REEDMOOR,
  CHARACTERIZATION_COMMUNITY_HEATHERTON,
  CHARACTERIZATION_COUNTRY_ARCADIA,
  CHARACTERIZATION_REGIONS,
  CHARACTERIZATION_STATE_ARCADIA_CITY,
  CHARACTERIZATION_STATE_LAKESHIRE,
  CHARACTERIZATION_STATE_HIGHMOOR,
} from '../rag/dataset/fixtures/hierarchical-location-characterization-catalog';

const { COUNTRY, STATE, DISTRICT, COMMUNITY, SETTLEMENT } = RegionType;

function catalogue(
  rows: Array<[id: string, type: RegionType, parentId: string | null]>,
): Map<string, AdministrativeRegionLink> {
  return new Map(
    rows.map(([id, type, parentId]) => [id, { id, type, parentId }]),
  );
}

const BASE = catalogue([
  ['arcadia', COUNTRY, null],
  ['southport', STATE, 'arcadia'],
  ['bayside', COMMUNITY, 'southport'],
  ['district', DISTRICT, 'southport'],
  ['sandmere', COMMUNITY, 'district'],
  ['eastbrook', SETTLEMENT, 'sandmere'],
  ['skip', SETTLEMENT, 'southport'],
  ['ungrouped', COMMUNITY, 'arcadia'],
  ['outland', COUNTRY, null],
  ['outland-state', STATE, 'outland'],
  ['outland-community', COMMUNITY, 'outland-state'],
]);

describe('administrativeChain: proven chains', () => {
  it('STATE: country ancestor, the state is its own state ancestor', () => {
    expect(administrativeChain('southport', BASE)).toEqual({
      ok: true,
      regionId: 'southport',
      regionType: STATE,
      ancestors: [{ id: 'arcadia', type: COUNTRY }],
      ancestorIds: ['arcadia'],
      stateAncestorId: 'southport',
    });
  });

  it('COMMUNITY under STATE: root first', () => {
    const chain = administrativeChain('bayside', BASE);
    expect(chain).toMatchObject({
      ok: true,
      regionType: COMMUNITY,
      ancestorIds: ['arcadia', 'southport'],
      stateAncestorId: 'southport',
    });
  });

  it('intermediate DISTRICT and SETTLEMENT levels keep the STATE ancestor', () => {
    expect(administrativeChain('sandmere', BASE)).toMatchObject({
      ok: true,
      ancestorIds: ['arcadia', 'southport', 'district'],
      stateAncestorId: 'southport',
    });
    expect(administrativeChain('eastbrook', BASE)).toMatchObject({
      ok: true,
      regionType: SETTLEMENT,
      ancestorIds: ['arcadia', 'southport', 'district', 'sandmere'],
      stateAncestorId: 'southport',
    });
  });

  it('skipping levels is allowed (SETTLEMENT → STATE)', () => {
    expect(administrativeChain('skip', BASE)).toMatchObject({
      ok: true,
      ancestorIds: ['arcadia', 'southport'],
      stateAncestorId: 'southport',
    });
  });

  it('COUNTRY and a region right under a country have no state ancestor', () => {
    expect(administrativeChain('arcadia', BASE)).toEqual({
      ok: true,
      regionId: 'arcadia',
      regionType: COUNTRY,
      ancestors: [],
      ancestorIds: [],
      stateAncestorId: null,
    });
    expect(administrativeChain('ungrouped', BASE)).toMatchObject({
      ok: true,
      ancestorIds: ['arcadia'],
      stateAncestorId: null,
    });
  });

  it('a foreign root keeps its own chain', () => {
    expect(administrativeChain('outland-community', BASE)).toMatchObject({
      ok: true,
      ancestorIds: ['outland', 'outland-state'],
      stateAncestorId: 'outland-state',
    });
  });

  it('real catalogue slice: Arcadia City ignores its coverage parent; Heatherton is Highmoor; Reedmoor is Lakeshire', () => {
    const real = new Map(
      CHARACTERIZATION_REGIONS.map((region) => [region.id, region]),
    );

    expect(
      administrativeChain(CHARACTERIZATION_STATE_ARCADIA_CITY, real),
    ).toMatchObject({
      ok: true,
      ancestorIds: [CHARACTERIZATION_COUNTRY_ARCADIA],
      stateAncestorId: CHARACTERIZATION_STATE_ARCADIA_CITY,
    });
    expect(
      administrativeChain(CHARACTERIZATION_COMMUNITY_HEATHERTON, real),
    ).toMatchObject({
      ok: true,
      ancestorIds: [
        CHARACTERIZATION_COUNTRY_ARCADIA,
        CHARACTERIZATION_STATE_HIGHMOOR,
      ],
      stateAncestorId: CHARACTERIZATION_STATE_HIGHMOOR,
    });
    expect(
      administrativeChain(CHARACTERIZATION_COMMUNITY_REEDMOOR, real),
    ).toMatchObject({
      ok: true,
      stateAncestorId: CHARACTERIZATION_STATE_LAKESHIRE,
    });
  });
});

describe('administrativeChain: fail-closed reasons', () => {
  it('REGION_NOT_FOUND for an unknown region', () => {
    expect(administrativeChain('missing', BASE)).toEqual({
      ok: false,
      regionId: 'missing',
      reason: 'REGION_NOT_FOUND',
    });
  });

  it('PARENT_NOT_FOUND for a broken chain, also high up', () => {
    const broken = catalogue([
      ['state', STATE, 'gone-country'],
      ['community', COMMUNITY, 'state'],
      ['orphan', COMMUNITY, 'gone-state'],
    ]);
    expect(administrativeChain('orphan', broken)).toMatchObject({
      reason: 'PARENT_NOT_FOUND',
    });
    expect(administrativeChain('community', broken)).toMatchObject({
      reason: 'PARENT_NOT_FOUND',
    });
  });

  it('CYCLE for self, two-node and higher cycles', () => {
    const cycles = catalogue([
      ['self', COMMUNITY, 'self'],
      ['a', STATE, 'b'],
      ['b', COUNTRY, 'a'],
      ['child', COMMUNITY, 'a'],
    ]);
    expect(administrativeChain('self', cycles)).toMatchObject({
      reason: 'CYCLE',
    });
    expect(administrativeChain('a', cycles)).toMatchObject({ reason: 'CYCLE' });
    expect(administrativeChain('child', cycles)).toMatchObject({
      reason: 'CYCLE',
    });
  });

  it('MULTIPLE_STATES for STATE → STATE and a chain with two states; it wins over type order', () => {
    const states = catalogue([
      ['arcadia', COUNTRY, null],
      ['outer', STATE, 'arcadia'],
      ['inner', STATE, 'outer'],
      ['community', COMMUNITY, 'inner'],
    ]);
    expect(administrativeChain('inner', states)).toMatchObject({
      reason: 'MULTIPLE_STATES',
    });
    expect(administrativeChain('community', states)).toMatchObject({
      reason: 'MULTIPLE_STATES',
    });
  });

  it('INVALID_TYPE_ORDER when a parent is not strictly above its child', () => {
    const order = catalogue([
      ['community', COMMUNITY, null],
      ['state', STATE, 'community'],
      ['c1', COMMUNITY, null],
      ['c2', COMMUNITY, 'c1'],
      ['country', COUNTRY, 'ua2'],
      ['ua2', COUNTRY, null],
    ]);
    expect(administrativeChain('state', order)).toMatchObject({
      reason: 'INVALID_TYPE_ORDER',
    });
    expect(administrativeChain('c2', order)).toMatchObject({
      reason: 'INVALID_TYPE_ORDER',
    });
    expect(administrativeChain('country', order)).toMatchObject({
      reason: 'INVALID_TYPE_ORDER',
    });
  });
});

describe('administrativeChain: determinism', () => {
  it('does not mutate the catalogue and returns frozen, equal results', () => {
    const before = JSON.stringify([...BASE.entries()]);
    const first = administrativeChain('eastbrook', BASE);
    const second = administrativeChain('eastbrook', BASE);

    expect(JSON.stringify([...BASE.entries()])).toBe(before);
    expect(second).toEqual(first);
    if (first.ok) {
      expect(Object.isFrozen(first.ancestors)).toBe(true);
      expect(Object.isFrozen(first.ancestorIds)).toBe(true);
    }
  });
});
