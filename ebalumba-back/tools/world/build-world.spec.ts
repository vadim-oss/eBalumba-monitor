import {
  buildWorld,
  RegionFeature,
  RegionType,
  serializeWorld,
} from './build-world';
import {
  isPointInRing,
  isSimpleRing,
  Position,
  Ring,
  signedArea,
} from './geometry';
import { COUNTRY_BBOX } from './world-spec';

const world = buildWorld();
const byCode = new Map(world.regions.map((f) => [f.properties.code, f]));

const ofType = (type: RegionType): RegionFeature[] =>
  world.regions.filter((f) => f.properties.type === type);

const ringOf = (feature: RegionFeature): Ring => {
  if (feature.geometry.type !== 'Polygon') {
    throw new Error(`${feature.properties.code} has no polygon`);
  }
  return feature.geometry.coordinates[0];
};

const pointOf = (feature: RegionFeature): Position => {
  if (feature.geometry.type !== 'Point') {
    throw new Error(`${feature.properties.code} is not a point`);
  }
  return feature.geometry.coordinates;
};

const children = (code: string): RegionFeature[] =>
  world.regions.filter((f) => f.properties.parentCode === code);

const ancestorOfType = (feature: RegionFeature, type: RegionType): string => {
  let current: RegionFeature | undefined = feature;
  while (current && current.properties.type !== type) {
    current = byCode.get(current.properties.parentCode ?? '');
  }
  if (!current) throw new Error(`${feature.properties.code} has no ${type}`);
  return current.properties.code;
};

const samePosition = (a: Position, b: Position): boolean =>
  a[0] === b[0] && a[1] === b[1];

const areaRegions = world.regions.filter((f) => f.geometry.type === 'Polygon');

/** A settlement inside the region: a guaranteed interior probe point. */
const probeOf = (feature: RegionFeature): Position =>
  pointOf(byCode.get(feature.properties.centerCode ?? '')!);

describe('Arcadia world generator', () => {
  describe('hierarchy', () => {
    it('has one country, 7 states, 21 districts and 63 communities', () => {
      expect(ofType('COUNTRY')).toHaveLength(1);
      expect(ofType('STATE')).toHaveLength(7);
      expect(ofType('DISTRICT')).toHaveLength(21);
      expect(ofType('COMMUNITY')).toHaveLength(63);
      expect(
        ofType('STATE').every((s) => children(s.properties.code).length === 3),
      ).toBe(true);
      expect(
        ofType('DISTRICT').every(
          (d) => children(d.properties.code).length === 3,
        ),
      ).toBe(true);
    });

    it('gives every community one centre and one to three other settlements', () => {
      for (const community of ofType('COMMUNITY')) {
        const settlements = children(community.properties.code);
        const centers = settlements.filter((s) => s.properties.isCenter);
        expect(centers).toHaveLength(1);
        expect(centers[0].properties.code).toBe(
          community.properties.centerCode,
        );
        expect(centers[0].properties.name).toBe(community.properties.name);
        expect(settlements.length - 1).toBeGreaterThanOrEqual(1);
        expect(settlements.length - 1).toBeLessThanOrEqual(3);
      }
    });

    it('uses unique uppercase snake-case codes and resolvable parents', () => {
      const codes = world.regions.map((f) => f.properties.code);
      expect(new Set(codes).size).toBe(codes.length);
      for (const feature of world.regions) {
        const { code, parentCode, type } = feature.properties;
        expect(code).toMatch(/^[A-Z0-9]+(_[A-Z0-9]+)*$/);
        if (type === 'COUNTRY') expect(parentCode).toBeNull();
        else expect(byCode.has(parentCode ?? '')).toBe(true);
      }
    });

    it('sets officialRegionCode on area regions only and coverage only on ARCADIA_CITY', () => {
      for (const feature of world.regions) {
        const { code, type, officialRegionCode, coverageParentCode } =
          feature.properties;
        expect(officialRegionCode).toBe(type === 'SETTLEMENT' ? null : code);
        expect(coverageParentCode).toBe(
          code === 'ARCADIA_CITY' ? 'LAKESHIRE' : null,
        );
      }
    });

    it('places the default demo community Lakeshire Harbour in Harbour District of Lakeshire', () => {
      const community = byCode.get('LAKESHIRE_HARBOUR')!;
      const district = byCode.get('LAKESHIRE_HARBOUR_DISTRICT')!;
      expect(community.properties).toMatchObject({
        name: 'Lakeshire Harbour',
        type: 'COMMUNITY',
        parentCode: 'LAKESHIRE_HARBOUR_DISTRICT',
        centerCode: 'LAKESHIRE_HARBOUR_CENTRE',
      });
      expect(district.properties).toMatchObject({
        name: 'Harbour District',
        parentCode: 'LAKESHIRE',
        centerCode: 'LAKESHIRE_HARBOUR_CENTRE',
      });
      expect(byCode.get('LAKESHIRE')!.properties.centerCode).toBe(
        'LAKESHIRE_HARBOUR_CENTRE',
      );
    });
  });

  describe('homonyms', () => {
    const settlementsNamed = (name: string): RegionFeature[] =>
      ofType('SETTLEMENT').filter((s) => s.properties.name === name);

    it('has a Riverton town centre in Northfield and a Riverton village in Southport', () => {
      const rivertons = settlementsNamed('Riverton');
      expect(rivertons).toHaveLength(2);
      const town = rivertons.find((s) => s.properties.isCenter)!;
      const village = rivertons.find((s) => !s.properties.isCenter)!;
      expect(town.properties.settlementKind).toBe('town');
      expect(ancestorOfType(town, 'STATE')).toBe('NORTHFIELD');
      expect(village.properties.settlementKind).toBe('village');
      expect(ancestorOfType(village, 'STATE')).toBe('SOUTHPORT');
      expect(town.properties.code).not.toBe(village.properties.code);
    });

    it('has Oakridge as a city in Eastmarch and Oakridge District in Westhaven', () => {
      const oakridge = settlementsNamed('Oakridge');
      expect(oakridge).toHaveLength(1);
      expect(oakridge[0].properties.settlementKind).toBe('city');
      expect(ancestorOfType(oakridge[0], 'STATE')).toBe('EASTMARCH');
      const districts = ofType('DISTRICT').filter(
        (d) => d.properties.name === 'Oakridge District',
      );
      expect(districts).toHaveLength(1);
      expect(districts[0].properties.parentCode).toBe('WESTHAVEN');
    });

    it('has Millbrook as a plain village in three different states', () => {
      const millbrooks = settlementsNamed('Millbrook');
      expect(millbrooks).toHaveLength(3);
      expect(millbrooks.every((s) => !s.properties.isCenter)).toBe(true);
      expect(
        millbrooks.every((s) => s.properties.settlementKind === 'village'),
      ).toBe(true);
      expect(
        new Set(millbrooks.map((s) => ancestorOfType(s, 'STATE'))).size,
      ).toBe(3);
      expect(new Set(millbrooks.map((s) => s.properties.code)).size).toBe(3);
    });

    it('has no other duplicate names', () => {
      const names = world.regions
        .filter((f) => f.properties.type !== 'COUNTRY')
        .filter((f) => !f.properties.isCenter)
        .map((f) => f.properties.name)
        .filter((name) => !['Riverton', 'Millbrook'].includes(name));
      expect(new Set(names).size).toBe(names.length);
    });
  });

  describe('geometry', () => {
    it('produces closed, simple, counter-clockwise rings', () => {
      for (const feature of areaRegions) {
        const ring = ringOf(feature);
        expect(ring.length).toBeGreaterThanOrEqual(4);
        expect(samePosition(ring[0], ring[ring.length - 1])).toBe(true);
        expect(signedArea(ring)).toBeGreaterThan(0);
        expect(isSimpleRing(ring)).toBe(true);
      }
    });

    it('keeps every coordinate inside the country bounding box', () => {
      const positions = world.regions.flatMap((f) =>
        f.geometry.type === 'Polygon'
          ? f.geometry.coordinates[0]
          : [f.geometry.coordinates],
      );
      for (const [lon, lat] of positions) {
        expect(lon).toBeGreaterThan(COUNTRY_BBOX.minLon);
        expect(lon).toBeLessThan(COUNTRY_BBOX.maxLon);
        expect(lat).toBeGreaterThan(COUNTRY_BBOX.minLat);
        expect(lat).toBeLessThan(COUNTRY_BBOX.maxLat);
      }
    });

    it('contains every child region in its parent', () => {
      for (const child of areaRegions.filter((f) => f.properties.parentCode)) {
        const parentRing = ringOf(byCode.get(child.properties.parentCode!)!);
        for (const vertex of ringOf(child)) {
          const onParentBoundary = parentRing.some((p) =>
            samePosition(p, vertex),
          );
          expect(onParentBoundary || isPointInRing(vertex, parentRing)).toBe(
            true,
          );
        }
      }
    });

    it('places every settlement inside its community', () => {
      for (const settlement of ofType('SETTLEMENT')) {
        const community = byCode.get(settlement.properties.parentCode!)!;
        expect(isPointInRing(pointOf(settlement), ringOf(community))).toBe(
          true,
        );
      }
    });

    it('tiles every parent with non-overlapping children', () => {
      for (const parent of areaRegions.filter(
        (f) => f.properties.type !== 'COMMUNITY',
      )) {
        const siblings = children(parent.properties.code);
        const childArea = siblings.reduce(
          (sum, s) => sum + signedArea(ringOf(s)),
          0,
        );
        expect(childArea).toBeCloseTo(signedArea(ringOf(parent)), 6);
        for (const a of siblings) {
          for (const b of siblings) {
            if (a === b) continue;
            expect(isPointInRing(probeOf(a), ringOf(b))).toBe(false);
            const bRing = ringOf(b);
            const intrudes = ringOf(a).some(
              (v) =>
                !bRing.some((p) => samePosition(p, v)) &&
                isPointInRing(v, bRing),
            );
            expect(intrudes).toBe(false);
          }
        }
      }
    });
  });

  describe('place labels', () => {
    it('labels the capital once at level 0, state centres at 1 and district centres at 2', () => {
      const levels = world.labels.map((label) => label[3]);
      expect(levels.filter((l) => l === 0)).toHaveLength(1);
      expect(levels.filter((l) => l === 1)).toHaveLength(6);
      expect(levels.filter((l) => l === 2)).toHaveLength(14);
      expect(world.labels.find((l) => l[3] === 0)![0]).toBe('Arcadia City');
    });
  });

  describe('determinism', () => {
    it('serializes identical output on repeated builds', () => {
      expect(serializeWorld(buildWorld())).toEqual(
        serializeWorld(buildWorld()),
      );
    });

    it('produces a different world for a different seed', () => {
      expect(serializeWorld(buildWorld(1)).regionsGeoJson).not.toBe(
        serializeWorld(world).regionsGeoJson,
      );
    });
  });
});
