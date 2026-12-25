import type { FindManyOptions, FindOperator } from 'typeorm';
import { RegionType } from '../../../common/enums';
import type { Region } from '../../../geo/entities/region.entity';

export const ARCADIA = region(
  'c0000000-0000-4000-8000-000000000001',
  'Arcadia',
  RegionType.COUNTRY,
  null,
);
export const WESTHAVEN = region(
  'c0000000-0000-4000-8000-000000000002',
  'Westhaven',
  RegionType.STATE,
  ARCADIA.id,
);
export const WESTMOOR_DISTRICT = region(
  'c0000000-0000-4000-8000-000000000003',
  'Westmoor District',
  RegionType.DISTRICT,
  WESTHAVEN.id,
);
export const WESTMOOR = region(
  'c0000000-0000-4000-8000-000000000004',
  'Westmoor',
  RegionType.COMMUNITY,
  WESTMOOR_DISTRICT.id,
);

/**
 * The three communities (one per state) whose `Millbrook` village alias
 * makes the tie the ambiguity specs stage: `name` and `code` are the
 * community's, `Millbrook` is the alias phrase. The same ids and names in
 * every spec that stages the tie.
 */
export const MILLBROOK_WESTHAVEN = {
  regionId: '2701428d-0273-4029-b2dd-6bf1e908bf5b',
  code: 'WESTMOOR',
  name: 'Westmoor',
  stateName: 'Westhaven',
} as const;
export const MILLBROOK_EASTMARCH = {
  regionId: '4d582c1c-6db3-4a18-8027-9b999f20bede',
  code: 'GREYWATER',
  name: 'Greywater',
  stateName: 'Eastmarch',
} as const;
export const MILLBROOK_HIGHMOOR = {
  regionId: '5287ec5e-3359-4ab6-ad76-afd2c896c708',
  code: 'CAIRNHILL',
  name: 'Cairnhill',
  stateName: 'Highmoor',
} as const;

const ARCADIA_REGIONS = [ARCADIA, WESTHAVEN, WESTMOOR_DISTRICT, WESTMOOR];

export function region(
  id: string,
  name: string,
  type: RegionType,
  parentId: string | null,
): Region {
  return {
    id,
    name,
    type,
    parentId,
    code: name.toUpperCase().replace(/\s+/g, '_'),
    districtName: null,
    centerPlaceType: null,
  } as Region;
}

/**
 * A `Repository<Region>.find` stand-in over a fixed catalogue: answers
 * `{ where: { id: In([...]) } }` lookups, the only query the tools use for
 * ancestry.
 */
export function regionFinder(catalogue: readonly Region[] = ARCADIA_REGIONS) {
  return (options?: FindManyOptions<Region>): Promise<Region[]> => {
    const where = options?.where as { id?: FindOperator<unknown> } | undefined;
    const ids: unknown = where?.id?.value;
    const wanted = Array.isArray(ids) ? ids : [];
    return Promise.resolve(
      catalogue.filter((item) => wanted.includes(item.id)),
    );
  };
}
