import { createHash } from 'crypto';
import { RegionType } from '../common/enums';

export enum OfficialAlertCoverageMode {
  DIRECT = 'DIRECT',
  INHERITED_STATE = 'INHERITED_STATE',
  INHERITED_DISTRICT = 'INHERITED_DISTRICT',
  /** Parent state tint when a community/district alert is active. */
  OVERVIEW_STATE = 'OVERVIEW_STATE',
}

export interface OfficialAlertClosingTargets {
  stateIds: string[];
  communityIds: string[];
}

export interface OfficialAlertCoverage {
  regionId: string;
  mode: OfficialAlertCoverageMode;
}

/** The subset of a `regions` row the coverage index needs. */
export interface OfficialAlertCoverageRegion {
  id: string;
  name: string;
  type: RegionType;
  /** Administrative parent; for a COMMUNITY this is its state. */
  parentId: string | null;
  officialRegionCode: string | null;
  /** COMMUNITY only: its DISTRICT region, when districts are seeded. */
  districtId?: string | null;
}

/** Read-only view of the official region hierarchy used by the debug tree. */
export interface OfficialAlertRegionHierarchy {
  nameOf(officialRegionCode: string): string | undefined;
  parentCodeOf(officialRegionCode: string): string | undefined;
}

const PUBLIC_ID_NAMESPACE = Buffer.from(
  'b3e1c0a47d2f5a918c6e1f9d4a2b8e70',
  'hex',
);

/**
 * Opaque UUID (v5 layout) derived from an official region code. Stable across
 * restarts so SSE clients can reconcile alerts without seeing provider codes.
 */
export function officialAlertPublicId(officialRegionCode: string): string {
  const hash = createHash('sha1')
    .update(PUBLIC_ID_NAMESPACE)
    .update(`official-region:${officialRegionCode}`)
    .digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Maps an official region code onto our `regions.id` UUIDs.
 *
 * A state alert covers the state directly and every community of the state
 * by inheritance; a district alert covers the communities of that district;
 * a community alert covers the community. District and community alerts also
 * tint their parent state (OVERVIEW_STATE) so the country overview shows them.
 */
export class OfficialAlertCoverageIndex implements OfficialAlertRegionHierarchy {
  private readonly coverageByCode = new Map<string, OfficialAlertCoverage[]>();
  private readonly regionByCode = new Map<
    string,
    OfficialAlertCoverageRegion
  >();
  private readonly regionById = new Map<string, OfficialAlertCoverageRegion>();
  private readonly communitiesByStateId = new Map<
    string,
    OfficialAlertCoverageRegion[]
  >();
  private readonly communitiesByDistrictId = new Map<
    string,
    OfficialAlertCoverageRegion[]
  >();

  static empty(): OfficialAlertCoverageIndex {
    return new OfficialAlertCoverageIndex();
  }

  static fromRegions(
    regions: OfficialAlertCoverageRegion[],
  ): OfficialAlertCoverageIndex {
    const index = new OfficialAlertCoverageIndex();
    for (const region of regions) {
      index.regionById.set(region.id, region);
      if (
        region.officialRegionCode &&
        !index.regionByCode.has(region.officialRegionCode)
      ) {
        index.regionByCode.set(region.officialRegionCode, region);
      }
      if (region.type !== RegionType.COMMUNITY) {
        continue;
      }
      if (region.parentId) {
        appendTo(index.communitiesByStateId, region.parentId, region);
      }
      if (region.districtId) {
        appendTo(index.communitiesByDistrictId, region.districtId, region);
      }
    }
    return index;
  }

  /** Whether any seeded region answers to this official code. */
  has(officialRegionCode: string): boolean {
    return this.regionByCode.has(officialRegionCode);
  }

  /**
   * Whether an alert on this code covers anything: only state, district and
   * community codes do (the country and settlements carry no alerts).
   */
  carriesAlerts(officialRegionCode: string): boolean {
    const type = this.regionByCode.get(officialRegionCode)?.type;
    return (
      type === RegionType.STATE ||
      type === RegionType.DISTRICT ||
      type === RegionType.COMMUNITY
    );
  }

  nameOf(officialRegionCode: string): string | undefined {
    return this.regionByCode.get(officialRegionCode)?.name;
  }

  /**
   * Official code of the nearest region above this one: the district for a
   * community (when districts are seeded), otherwise the administrative parent.
   */
  parentCodeOf(officialRegionCode: string): string | undefined {
    const region = this.regionByCode.get(officialRegionCode);
    if (!region) {
      return undefined;
    }
    for (const parentId of [region.districtId, region.parentId]) {
      const parentCode = parentId
        ? this.regionById.get(parentId)?.officialRegionCode
        : null;
      if (parentCode) {
        return parentCode;
      }
    }
    return undefined;
  }

  coverageFor(officialRegionCode: string): OfficialAlertCoverage[] {
    const cached = this.coverageByCode.get(officialRegionCode);
    if (cached) {
      return cached;
    }
    const resolved = this.resolve(officialRegionCode);
    this.coverageByCode.set(officialRegionCode, resolved);
    return resolved;
  }

  /**
   * Official codes that receive map fill for an alert on this code: the code
   * itself followed by the codes of every covered region.
   */
  paintTargetCodesFor(officialRegionCode: string): string[] {
    const codes = new Set<string>([officialRegionCode]);
    for (const item of this.coverageFor(officialRegionCode)) {
      const code = this.regionById.get(item.regionId)?.officialRegionCode;
      if (code) {
        codes.add(code);
      }
    }
    return [...codes];
  }

  /**
   * Regions whose unofficial ThreatEvents may be closed by an official
   * all-clear on this code. OVERVIEW_STATE is excluded: a community all-clear
   * must never end state-wide events.
   */
  closingTargetsFor(officialRegionCode: string): OfficialAlertClosingTargets {
    const stateIds: string[] = [];
    const communityIds: string[] = [];
    for (const item of this.coverageFor(officialRegionCode)) {
      if (item.mode === OfficialAlertCoverageMode.OVERVIEW_STATE) {
        continue;
      }
      const region = this.regionById.get(item.regionId);
      if (
        item.mode === OfficialAlertCoverageMode.DIRECT &&
        region?.type === RegionType.STATE
      ) {
        stateIds.push(item.regionId);
        continue;
      }
      communityIds.push(item.regionId);
    }
    return { stateIds, communityIds };
  }

  private resolve(officialRegionCode: string): OfficialAlertCoverage[] {
    const region = this.regionByCode.get(officialRegionCode);
    if (!region) {
      return [];
    }
    switch (region.type) {
      case RegionType.COUNTRY:
        return [];
      case RegionType.STATE:
        return this.resolveState(region);
      case RegionType.DISTRICT:
        return this.resolveDistrict(region);
      default:
        return this.withOverviewState(
          [{ regionId: region.id, mode: OfficialAlertCoverageMode.DIRECT }],
          region.parentId,
        );
    }
  }

  private resolveState(
    state: OfficialAlertCoverageRegion,
  ): OfficialAlertCoverage[] {
    return [
      { regionId: state.id, mode: OfficialAlertCoverageMode.DIRECT },
      ...(this.communitiesByStateId.get(state.id) ?? []).map((community) => ({
        regionId: community.id,
        mode: OfficialAlertCoverageMode.INHERITED_STATE,
      })),
    ];
  }

  private resolveDistrict(
    district: OfficialAlertCoverageRegion,
  ): OfficialAlertCoverage[] {
    const coverage = (this.communitiesByDistrictId.get(district.id) ?? []).map(
      (community) => ({
        regionId: community.id,
        mode: OfficialAlertCoverageMode.INHERITED_DISTRICT,
      }),
    );
    return this.withOverviewState(coverage, district.parentId);
  }

  private withOverviewState(
    coverage: OfficialAlertCoverage[],
    stateId: string | null,
  ): OfficialAlertCoverage[] {
    const state = stateId ? this.regionById.get(stateId) : undefined;
    if (
      state?.type !== RegionType.STATE ||
      coverage.some((item) => item.regionId === state.id)
    ) {
      return coverage;
    }
    return [
      ...coverage,
      { regionId: state.id, mode: OfficialAlertCoverageMode.OVERVIEW_STATE },
    ];
  }
}

function appendTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) {
    existing.push(value);
    return;
  }
  map.set(key, [value]);
}
