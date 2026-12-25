import { RegionType } from '../../common/enums';
import { OfficialAlertCoverageRegion } from '../official-alert-coverage';

/**
 * A small slice of the region catalogue: one state with two districts and
 * three communities, plus a second state, each addressed by its official code.
 *
 * LAKESHIRE (state)
 *   HARBOUR_DISTRICT -> LAKESHIRE_HARBOUR, PIER_HEIGHTS
 *   NORTH_SHORE_DISTRICT -> REED_BAY (no official code of its own)
 * EASTMARCH (state, no communities)
 */
export const COVERAGE_IDS = {
  country: 'region-arcadia',
  lakeshire: 'region-lakeshire',
  harbourDistrict: 'region-harbour-district',
  northShoreDistrict: 'region-north-shore-district',
  lakeshireHarbour: 'region-lakeshire-harbour',
  pierHeights: 'region-pier-heights',
  reedBay: 'region-reed-bay',
  eastmarch: 'region-eastmarch',
} as const;

export function coverageRegions(): OfficialAlertCoverageRegion[] {
  const ids = COVERAGE_IDS;
  return [
    {
      id: ids.country,
      name: 'Arcadia',
      type: RegionType.COUNTRY,
      parentId: null,
      officialRegionCode: 'ARCADIA',
    },
    {
      id: ids.lakeshire,
      name: 'Lakeshire',
      type: RegionType.STATE,
      parentId: ids.country,
      officialRegionCode: 'LAKESHIRE',
    },
    {
      id: ids.harbourDistrict,
      name: 'Harbour District',
      type: RegionType.DISTRICT,
      parentId: ids.lakeshire,
      officialRegionCode: 'HARBOUR_DISTRICT',
    },
    {
      id: ids.northShoreDistrict,
      name: 'North Shore District',
      type: RegionType.DISTRICT,
      parentId: ids.lakeshire,
      officialRegionCode: 'NORTH_SHORE_DISTRICT',
    },
    {
      id: ids.lakeshireHarbour,
      name: 'Lakeshire Harbour',
      type: RegionType.COMMUNITY,
      parentId: ids.lakeshire,
      districtId: ids.harbourDistrict,
      officialRegionCode: 'LAKESHIRE_HARBOUR',
    },
    {
      id: ids.pierHeights,
      name: 'Pier Heights',
      type: RegionType.COMMUNITY,
      parentId: ids.lakeshire,
      districtId: ids.harbourDistrict,
      officialRegionCode: 'PIER_HEIGHTS',
    },
    {
      id: ids.reedBay,
      name: 'Reed Bay',
      type: RegionType.COMMUNITY,
      parentId: ids.lakeshire,
      districtId: ids.northShoreDistrict,
      officialRegionCode: null,
    },
    {
      id: ids.eastmarch,
      name: 'Eastmarch',
      type: RegionType.STATE,
      parentId: ids.country,
      officialRegionCode: 'EASTMARCH',
    },
  ];
}
