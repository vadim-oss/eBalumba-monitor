/**
 * Hand-written description of the fictional country Arcadia. Everything that
 * is a naming or layout decision lives here; `build-world.ts` turns it into
 * geometry. Names are English-only and invented.
 *
 * Layout model: the country is a lattice of 27 x 18 cells (column 0 is the
 * west edge, row 0 is the north edge). Every state is a rectangle of cells,
 * split into three districts along `districtAxis`, and every district is split
 * into three communities along the other axis. Because all polygons are traced
 * over the same jittered lattice, siblings share their edges exactly.
 */

export type SettlementKind = 'city' | 'town' | 'village';

export type SplitAxis = 'columns' | 'rows';

export interface CellRect {
  readonly column: number;
  readonly row: number;
  readonly columns: number;
  readonly rows: number;
}

export interface CommunitySpec {
  /** Community name; its centre settlement carries the same name. */
  readonly name: string;
  /** Overrides the default kind of the centre settlement. */
  readonly centerKind?: SettlementKind;
  /** Non-centre settlement names that must appear in this community. */
  readonly requiredSettlements?: readonly string[];
}

export interface DistrictSpec {
  readonly name: string;
  /** The first community holds the district centre. */
  readonly communities: readonly [CommunitySpec, CommunitySpec, CommunitySpec];
}

export interface StateSpec {
  readonly code: string;
  readonly name: string;
  readonly rect: CellRect;
  readonly districtAxis: SplitAxis;
  /** The first district holds the state centre. */
  readonly districts: readonly [DistrictSpec, DistrictSpec, DistrictSpec];
  /** Threat-coverage parent (a city-state covered by its surrounding state). */
  readonly coverageParentCode?: string;
}

/** Seed of the deterministic PRNG; changing it reshapes every border. */
/** The ASCII bytes of "ARCD"; every generated coordinate and name follows from it. */
export const WORLD_SEED = 0x41524344;

export const COUNTRY = { code: 'ARCADIA', name: 'Arcadia' } as const;

/** The state whose centre is the national capital (label level 0). */
export const CAPITAL_STATE_CODE = 'ARCADIA_CITY';

export const LATTICE = {
  columns: 27,
  rows: 18,
  /** Longitude of column line 0. */
  west: -29.5,
  /** Latitude of row line 0. */
  north: 47.5,
  /** Cell width: 27 columns span 9 degrees of longitude. */
  cellLon: 1 / 3,
  /** Cell height: 18 rows span 7 degrees of latitude. */
  cellLat: 7 / 18,
  /** Maximum vertex displacement as a fraction of a cell (must stay < 0.5). */
  jitter: 0.28,
  /** Decimal places kept in every coordinate. */
  precision: 5,
} as const;

/** Bounding box every generated coordinate must stay within. */
export const COUNTRY_BBOX = {
  minLon: -30,
  maxLon: -20,
  minLat: 40,
  maxLat: 48,
} as const;

/**
 * Probability table for the number of non-centre settlements per community
 * (1, 2 or 3). Weighted towards one: 63 communities give about 140 settlements.
 */
export const EXTRA_SETTLEMENT_WEIGHTS: readonly [number, number, number] = [
  0.85, 0.1, 0.05,
];

const community = (
  name: string,
  extra: Omit<CommunitySpec, 'name'> = {},
): CommunitySpec => ({ name, ...extra });

export const STATES: readonly StateSpec[] = [
  {
    code: 'NORTHFIELD',
    name: 'Northfield',
    rect: { column: 6, row: 0, columns: 15, rows: 6 },
    districtAxis: 'columns',
    districts: [
      {
        name: 'Northgate District',
        communities: [
          community('Northgate'),
          community('Pinecrest'),
          community('Elkhorn'),
        ],
      },
      {
        name: 'Frostvale District',
        communities: [
          community('Frostvale'),
          community('Riverton', { centerKind: 'town' }),
          community('Coldwater'),
        ],
      },
      {
        name: 'Birchwood District',
        communities: [
          community('Birchwood'),
          community('Stonebridge'),
          community('Hollowmere'),
        ],
      },
    ],
  },
  {
    code: 'EASTMARCH',
    name: 'Eastmarch',
    rect: { column: 21, row: 2, columns: 6, rows: 12 },
    districtAxis: 'rows',
    districts: [
      {
        name: 'Marchfield District',
        communities: [
          community('Oakridge'),
          community('Marchfield'),
          community('Copperton'),
        ],
      },
      {
        name: 'Ashford District',
        communities: [
          community('Ashford'),
          community('Thornbury'),
          community('Redcliff'),
        ],
      },
      {
        name: 'Greywater District',
        communities: [
          community('Greywater', { requiredSettlements: ['Millbrook'] }),
          community('Kestrel Point'),
          community('Brackenford'),
        ],
      },
    ],
  },
  {
    code: 'WESTHAVEN',
    name: 'Westhaven',
    rect: { column: 0, row: 3, columns: 6, rows: 12 },
    districtAxis: 'rows',
    districts: [
      {
        name: 'Havenford District',
        communities: [
          community('Havenford'),
          community('Seabrook'),
          community('Gullcliff'),
        ],
      },
      {
        name: 'Oakridge District',
        communities: [
          community('Elmstead'),
          community('Foxhollow'),
          community('Ridgeway'),
        ],
      },
      {
        name: 'Westmoor District',
        communities: [
          community('Westmoor', { requiredSettlements: ['Millbrook'] }),
          community('Saltmarsh'),
          community('Driftwood'),
        ],
      },
    ],
  },
  {
    code: 'SOUTHPORT',
    name: 'Southport',
    rect: { column: 6, row: 12, columns: 15, rows: 6 },
    districtAxis: 'columns',
    districts: [
      {
        name: 'Port Aldin District',
        communities: [
          community('Port Aldin'),
          community('Bayside'),
          community('Sandmere'),
        ],
      },
      {
        name: 'Cedarfield District',
        communities: [
          community('Cedarfield'),
          community('Wrenfield'),
          community('Marlowe'),
        ],
      },
      {
        name: 'Southdown District',
        communities: [
          community('Southdown', { requiredSettlements: ['Riverton'] }),
          community('Fairhaven'),
          community('Clayton'),
        ],
      },
    ],
  },
  {
    code: 'LAKESHIRE',
    name: 'Lakeshire',
    rect: { column: 12, row: 6, columns: 6, rows: 6 },
    districtAxis: 'rows',
    districts: [
      {
        name: 'Harbour District',
        communities: [
          community('Lakeshire Harbour'),
          community('Willowbank'),
          community('Reedmoor'),
        ],
      },
      {
        name: 'Mirrorlake District',
        communities: [
          community('Mirrorlake'),
          community('Heronsgate'),
          community('Lindenford'),
        ],
      },
      {
        name: 'Shorewood District',
        communities: [
          community('Shorewood'),
          community('Bramblecove'),
          community('Fernhill'),
        ],
      },
    ],
  },
  {
    code: 'HIGHMOOR',
    name: 'Highmoor',
    rect: { column: 6, row: 6, columns: 6, rows: 6 },
    districtAxis: 'columns',
    districts: [
      {
        name: 'Highcrag District',
        communities: [
          community('Highcrag'),
          community('Granitefall'),
          community('Eaglesmoor'),
        ],
      },
      {
        name: 'Heatherton District',
        communities: [
          community('Heatherton'),
          community('Blackstone'),
          community('Windmere'),
        ],
      },
      {
        name: 'Cairnhill District',
        communities: [
          community('Cairnhill', { requiredSettlements: ['Millbrook'] }),
          community('Moorside'),
          community('Larkspur'),
        ],
      },
    ],
  },
  {
    code: 'ARCADIA_CITY',
    name: 'Arcadia City',
    rect: { column: 18, row: 6, columns: 3, rows: 6 },
    districtAxis: 'rows',
    coverageParentCode: 'LAKESHIRE',
    districts: [
      {
        name: 'Central District',
        communities: [
          community('Midtown'),
          community('Old Quarter'),
          community('Riverside'),
        ],
      },
      {
        name: 'North Bank District',
        communities: [
          community('North Bank'),
          community('Parkview'),
          community('Kingsgate'),
        ],
      },
      {
        name: 'Docklands District',
        communities: [
          community('Docklands'),
          community('Canal Row'),
          community('Eastwharf'),
        ],
      },
    ],
  },
];

export { SETTLEMENT_NAME_POOL } from './settlement-names';
