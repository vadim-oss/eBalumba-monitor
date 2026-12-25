import {
  createRandom,
  GridCell,
  isPointInRing,
  Position,
  Random,
  Ring,
} from './geometry';
import { Lattice, otherAxis, rectCells, splitRect } from './lattice';
import {
  CAPITAL_STATE_CODE,
  CellRect,
  COUNTRY,
  CommunitySpec,
  DistrictSpec,
  EXTRA_SETTLEMENT_WEIGHTS,
  SETTLEMENT_NAME_POOL,
  SettlementKind,
  STATES,
  StateSpec,
  WORLD_SEED,
} from './world-spec';
import type {
  GeneratedWorld,
  PlaceLabel,
  RegionFeature,
  RegionProperties,
} from './world-features';

export type {
  GeneratedWorld,
  PlaceLabel,
  PointGeometry,
  PolygonGeometry,
  RegionFeature,
  RegionProperties,
  RegionType,
} from './world-features';

/**
 * Region code scheme (stable, uppercase snake case, derived from names):
 *
 *   COUNTRY     ARCADIA
 *   STATE       slug(state name)                    LAKESHIRE, ARCADIA_CITY
 *   DISTRICT    <STATE>_<slug(district name)>       LAKESHIRE_HARBOUR_DISTRICT
 *   COMMUNITY   slug(community name)                LAKESHIRE_HARBOUR, RIVERTON
 *   SETTLEMENT  centre:  <COMMUNITY>_CENTRE         LAKESHIRE_HARBOUR_CENTRE
 *               other:   <COMMUNITY>_<slug(name)>   SOUTHDOWN_RIVERTON
 *
 * Community names are unique country-wide, so community codes need no state
 * prefix. Settlement codes are scoped by their community, which is what keeps
 * homonyms (two Rivertons, three Millbrooks) distinct. `parentCode` follows
 * the administrative tree: STATE -> COUNTRY, DISTRICT -> STATE,
 * COMMUNITY -> DISTRICT, SETTLEMENT -> COMMUNITY.
 */
export function toCode(...parts: readonly string[]): string {
  return parts
    .map((part) =>
      part
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, ''),
    )
    .join('_');
}

const MIN_SETTLEMENT_SPACING_DEG = 0.06;
const MAX_PLACEMENT_ATTEMPTS = 2000;
/** A settlement point stays this fraction of the cell away from each edge. */
const SETTLEMENT_CELL_MARGIN = 0.2;
/** The fraction of the cell the point may fall in: 1 - 2 * SETTLEMENT_CELL_MARGIN. */
const SETTLEMENT_CELL_SPAN = 0.6;

function shuffled<T>(items: readonly T[], random: Random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function extraSettlementCount(random: Random, required: number): number {
  const roll = random();
  let cumulative = 0;
  let count = EXTRA_SETTLEMENT_WEIGHTS.length;
  for (let i = 0; i < EXTRA_SETTLEMENT_WEIGHTS.length; i += 1) {
    cumulative += EXTRA_SETTLEMENT_WEIGHTS[i];
    if (roll < cumulative) {
      count = i + 1;
      break;
    }
  }
  return Math.max(count, required);
}

function areaFeature(
  properties: Omit<
    RegionProperties,
    'isCenter' | 'settlementKind' | 'officialRegionCode'
  >,
  ring: Position[],
): RegionFeature {
  return {
    type: 'Feature',
    properties: {
      code: properties.code,
      name: properties.name,
      type: properties.type,
      parentCode: properties.parentCode,
      isCenter: null,
      settlementKind: null,
      coverageParentCode: properties.coverageParentCode,
      officialRegionCode: properties.code,
      centerCode: properties.centerCode,
    },
    geometry: { type: 'Polygon', coordinates: [ring] },
  };
}

interface Buckets {
  states: RegionFeature[];
  districts: RegionFeature[];
  communities: RegionFeature[];
  settlements: RegionFeature[];
  labels: PlaceLabel[];
}

class WorldBuilder {
  private readonly random: Random;
  private readonly lattice: Lattice;
  private readonly namePool: string[];
  private readonly out: Buckets = {
    states: [],
    districts: [],
    communities: [],
    settlements: [],
    labels: [],
  };

  constructor(seed: number) {
    this.random = createRandom(seed);
    this.lattice = new Lattice(this.random);
    this.namePool = shuffled(SETTLEMENT_NAME_POOL, this.random);
  }

  build(): GeneratedWorld {
    const allCells: GridCell[] = [];
    for (const state of STATES) {
      allCells.push(...rectCells(state.rect));
      this.addState(state);
    }
    const outline = this.lattice.ring(allCells);
    const capital = this.out.states.find(
      (s) => s.properties.code === CAPITAL_STATE_CODE,
    );
    const country = areaFeature(
      {
        code: COUNTRY.code,
        name: COUNTRY.name,
        type: 'COUNTRY',
        parentCode: null,
        coverageParentCode: null,
        centerCode: capital?.properties.centerCode ?? null,
      },
      outline,
    );
    const { states, districts, communities, settlements, labels } = this.out;
    return {
      regions: [
        country,
        ...states,
        ...districts,
        ...communities,
        ...settlements,
      ],
      outline,
      labels,
    };
  }

  private addState(state: StateSpec): void {
    const districtRects = splitRect(state.rect, state.districtAxis);
    const centers = state.districts.map((district, index) =>
      this.addDistrict(state, district, districtRects[index], index === 0),
    );
    const stateCenter = centers[0];
    this.out.states.push(
      areaFeature(
        {
          code: state.code,
          name: state.name,
          type: 'STATE',
          parentCode: COUNTRY.code,
          coverageParentCode: state.coverageParentCode ?? null,
          centerCode: stateCenter.code,
        },
        this.lattice.ring(rectCells(state.rect)),
      ),
    );
    const capital = state.code === CAPITAL_STATE_CODE;
    this.addLabel(
      capital ? state.name : stateCenter.name,
      stateCenter.position,
      capital ? 0 : 1,
    );
    for (const center of centers.slice(1)) {
      this.addLabel(center.name, center.position, 2);
    }
  }

  private addDistrict(
    state: StateSpec,
    district: DistrictSpec,
    rect: CellRect,
    isStateCenter: boolean,
  ): PlacedCenter {
    const code = toCode(state.code, district.name);
    const communityRects = splitRect(rect, otherAxis(state.districtAxis));
    const centers = district.communities.map((community, index) =>
      this.addCommunity(state, code, community, communityRects[index], {
        isStateCenter: isStateCenter && index === 0,
        isDistrictCenter: index === 0,
      }),
    );
    this.out.districts.push(
      areaFeature(
        {
          code,
          name: district.name,
          type: 'DISTRICT',
          parentCode: state.code,
          coverageParentCode: null,
          centerCode: centers[0].code,
        },
        this.lattice.ring(rectCells(rect)),
      ),
    );
    return centers[0];
  }

  private addCommunity(
    state: StateSpec,
    districtCode: string,
    community: CommunitySpec,
    rect: CellRect,
    role: { isStateCenter: boolean; isDistrictCenter: boolean },
  ): PlacedCenter {
    const code = toCode(community.name);
    const cells = rectCells(rect);
    const ring = this.lattice.ring(cells);
    const required = community.requiredSettlements ?? [];
    const extraCount = extraSettlementCount(this.random, required.length);
    const extraNames = [...required];
    while (extraNames.length < extraCount) {
      const name = this.namePool.shift();
      if (!name) throw new Error('Settlement name pool exhausted');
      extraNames.push(name);
    }
    const positions = this.placePoints(cells, ring, 1 + extraNames.length);
    const centerKind: SettlementKind =
      community.centerKind ??
      (role.isStateCenter
        ? 'city'
        : role.isDistrictCenter
          ? 'town'
          : 'village');
    const otherKind: SettlementKind =
      state.code === CAPITAL_STATE_CODE ? 'town' : 'village';
    const centerCode = toCode(code, 'CENTRE');
    this.addSettlement(
      centerCode,
      community.name,
      code,
      true,
      centerKind,
      positions[0],
    );
    extraNames.forEach((name, index) =>
      this.addSettlement(
        toCode(code, name),
        name,
        code,
        false,
        otherKind,
        positions[index + 1],
      ),
    );
    this.out.communities.push(
      areaFeature(
        {
          code,
          name: community.name,
          type: 'COMMUNITY',
          parentCode: districtCode,
          coverageParentCode: null,
          centerCode,
        },
        ring,
      ),
    );
    return { code: centerCode, name: community.name, position: positions[0] };
  }

  private addSettlement(
    code: string,
    name: string,
    parentCode: string,
    isCenter: boolean,
    settlementKind: SettlementKind,
    position: Position,
  ): void {
    this.out.settlements.push({
      type: 'Feature',
      properties: {
        code,
        name,
        type: 'SETTLEMENT',
        parentCode,
        isCenter,
        settlementKind,
        coverageParentCode: null,
        officialRegionCode: null,
        centerCode: null,
      },
      geometry: { type: 'Point', coordinates: position },
    });
  }

  private addLabel(name: string, position: Position, level: number): void {
    this.out.labels.push([name, position[0], position[1], level]);
  }

  /** Random points inside the ring, kept away from cell edges and each other. */
  private placePoints(
    cells: readonly GridCell[],
    ring: Ring,
    count: number,
  ): Position[] {
    const points: Position[] = [];
    for (let attempt = 0; points.length < count; attempt += 1) {
      if (attempt >= MAX_PLACEMENT_ATTEMPTS) {
        throw new Error('Could not place settlements inside community');
      }
      const cell = cells[Math.floor(this.random() * cells.length)];
      const point = this.lattice.pointInCell(
        cell,
        SETTLEMENT_CELL_MARGIN + SETTLEMENT_CELL_SPAN * this.random(),
        SETTLEMENT_CELL_MARGIN + SETTLEMENT_CELL_SPAN * this.random(),
      );
      const crowded = points.some(
        (other) =>
          Math.hypot(other[0] - point[0], other[1] - point[1]) <
          MIN_SETTLEMENT_SPACING_DEG,
      );
      if (!crowded && isPointInRing(point, ring)) points.push(point);
    }
    return points;
  }
}

interface PlacedCenter {
  code: string;
  name: string;
  position: Position;
}

/** Builds the whole world from the spec; pure and deterministic per seed. */
export function buildWorld(seed: number = WORLD_SEED): GeneratedWorld {
  return new WorldBuilder(seed).build();
}

interface SerializedWorld {
  regionsGeoJson: string;
  outlineGeoJson: string;
  placeLabelsJson: string;
}

function featureCollection(features: readonly unknown[]): string {
  const lines = features.map((feature) => `    ${JSON.stringify(feature)}`);
  return `{\n  "type": "FeatureCollection",\n  "features": [\n${lines.join(',\n')}\n  ]\n}\n`;
}

/** Stable text form: one feature or label per line, LF endings. */
export function serializeWorld(world: GeneratedWorld): SerializedWorld {
  const outlineFeature = {
    type: 'Feature',
    properties: { code: COUNTRY.code, name: COUNTRY.name },
    geometry: { type: 'Polygon', coordinates: [world.outline] },
  };
  const labelLines = world.labels.map((label) => `  ${JSON.stringify(label)}`);
  return {
    regionsGeoJson: featureCollection(world.regions),
    outlineGeoJson: featureCollection([outlineFeature]),
    placeLabelsJson: `[\n${labelLines.join(',\n')}\n]\n`,
  };
}
