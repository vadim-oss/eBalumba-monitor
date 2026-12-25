import { Injectable } from '@nestjs/common';
import { ProcessingState } from '../state/processing-state';
import { LocationAliasIndexService } from '../../geo/location-alias-index.service';
import { Region } from '../../geo/entities/region.entity';
import { buildLocationResolution } from '../location-resolution';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import { locationFromRegion } from '../claims/location-from-hit';
import { RegionType } from '../../common/enums';
import { PipelineNodeBase } from './pipeline-node';

@Injectable()
export class ResolveLocationNode extends PipelineNodeBase {
  readonly name = 'resolveLocation';

  constructor(private readonly aliasIndex: LocationAliasIndexService) {
    super();
  }

  async execute(state: ProcessingState): Promise<ProcessingState> {
    const snapshot = await this.aliasIndex.getSnapshot();
    const usedDefaultRegion = this.applyDefaultRegion(
      state,
      snapshot.regionsById,
    );
    state.location.usedDefaultRegion = usedDefaultRegion;
    state.location.countryClaimLocation = this.resolveCountryLocation(
      state,
      snapshot.regionsById,
    );

    state.location.resolution = buildLocationResolution({
      selected: state.location.hits,
      ambiguous: state.location.ambiguousHits,
      usedDefaultRegion,
      agentSelected: false,
      defaultRegionId: state.message.defaultRegionId,
    });

    return state;
  }

  /**
   * Channel-level fallback: a source "about Lakeshire" still paints that state
   * when the specific message has no place name. Named aliases/regions win.
   * Ambiguous place names must not fall back to the whole default region.
   *
   * defaultClaimLocation stays available as a per-segment claim fallback even
   * when other sentences already named a place.
   */
  private applyDefaultRegion(
    state: ProcessingState,
    regionsById: Map<string, Region>,
  ): boolean {
    if (!state.message.defaultRegionId) {
      state.location.defaultClaimLocation = null;
      return false;
    }

    const region = regionsById.get(state.message.defaultRegionId);
    if (!region) {
      state.location.defaultClaimLocation = null;
      return false;
    }

    state.location.defaultClaimLocation = locationFromRegion(
      region,
      ancestorIds(region, regionsById),
    );

    const hasNamedPlace =
      state.location.hits.length > 0 || state.location.ambiguousHits.length > 0;
    return !hasNamedPlace;
  }

  private resolveCountryLocation(
    state: ProcessingState,
    regionsById: Map<string, Region>,
  ): ResolvedClaim['location'] | null {
    for (const hit of state.location.hits) {
      if (hit.region.type === RegionType.COUNTRY) {
        return locationFromRegion(hit.region);
      }
    }
    const countries = [...regionsById.values()].filter(
      (region) => region.type === RegionType.COUNTRY,
    );
    if (countries.length === 1 && countries[0]) {
      return locationFromRegion(countries[0]);
    }
    return null;
  }
}

/**
 * The nearest country, state and community above `region`, read from the
 * region catalog (a district between a state and a community is skipped).
 */
function ancestorIds(
  region: Region,
  regionsById: Map<string, Region>,
): {
  countryId: string | null;
  stateId: string | null;
  communityId: string | null;
} {
  const ids = {
    countryId: null as string | null,
    stateId: null as string | null,
    communityId: null as string | null,
  };
  const visited = new Set<string>([region.id]);
  let parentId = region.parentId;
  while (parentId && !visited.has(parentId)) {
    visited.add(parentId);
    const parent = regionsById.get(parentId);
    if (!parent) {
      break;
    }
    if (parent.type === RegionType.COUNTRY) {
      ids.countryId ??= parent.id;
    } else if (parent.type === RegionType.STATE) {
      ids.stateId ??= parent.id;
    } else if (parent.type === RegionType.COMMUNITY) {
      ids.communityId ??= parent.id;
    }
    parentId = parent.parentId;
  }
  return ids;
}
