import { LocationAlias } from './entities/location-alias.entity';
import {
  administrativeChain,
  type AdministrativeChain,
} from './administrative-chain';
import { Region } from './entities/region.entity';
import { RegionType } from '../common/enums';
import {
  aliasFirstToken,
  findLocationPhraseSpans,
  isGenericAliasPhrase,
  normalizeAliasPhrase,
  tokenizeLocationText,
} from './location-alias-phrase';
import {
  districtMentioned,
  stateMentioned,
} from './location-alias-disambiguation';

export { disambiguateLocationAliases } from './location-alias-disambiguation';

export type LocationMatchOrigin = 'ALIAS' | 'REGION_NAME';

export interface IndexedLocationPhrase {
  origin: LocationMatchOrigin;
  alias: LocationAlias | null;
  region: Region;
  community: Region | null;
  state: Region | null;
  country?: Region | null;
  /**
   * Proven administrative chain of `region` (parent_id only). Built with the
   * index; hits made elsewhere (hand-built test objects) may lack it, and then
   * carry no geo structure at all.
   */
  administrative?: AdministrativeChain;
  normalizedPhrase: string;
  firstToken: string;
}

export interface LocationAliasIndexSnapshot {
  byFirstToken: Map<string, IndexedLocationPhrase[]>;
  regionsById: Map<string, Region>;
}

export interface AliasDisambiguationInput {
  matches: IndexedLocationPhrase[];
  normalizedText: string;
  defaultStateId: string | null;
  trustedStateIds?: string[];
  sourceId: string | null;
}

const MIN_REGION_NAME_LENGTH = 3;

export function buildLocationAliasIndex(
  aliases: LocationAlias[],
  regions: Region[],
): LocationAliasIndexSnapshot {
  const regionsById = new Map(regions.map((region) => [region.id, region]));
  const chains = new Map(
    regions.map((region) => [
      region.id,
      administrativeChain(region.id, regionsById),
    ]),
  );
  const byFirstToken = new Map<string, IndexedLocationPhrase[]>();
  const seen = new Set<string>();

  const add = (item: IndexedLocationPhrase): void => {
    const key = `${item.origin}|${item.normalizedPhrase}|${item.region.id}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    const bucket = byFirstToken.get(item.firstToken) ?? [];
    bucket.push(item);
    byFirstToken.set(item.firstToken, bucket);
  };

  for (const alias of aliases) {
    const region = regionsById.get(alias.regionId);
    if (!region) {
      continue;
    }
    const normalizedPhrase =
      alias.normalizedPhrase || normalizeAliasPhrase(alias.phrase);
    const firstToken = aliasFirstToken(normalizedPhrase);
    if (!firstToken) {
      continue;
    }
    add({
      origin: 'ALIAS',
      alias,
      region,
      community: region.type === RegionType.COMMUNITY ? region : null,
      state: resolveState(region, regionsById),
      country: resolveCountry(region, regionsById),
      administrative: chains.get(region.id),
      normalizedPhrase,
      firstToken,
    });
  }

  for (const region of regions) {
    const normalizedPhrase = normalizeAliasPhrase(region.name);
    if (
      normalizedPhrase.length < MIN_REGION_NAME_LENGTH ||
      isGenericAliasPhrase(normalizedPhrase)
    ) {
      continue;
    }
    const firstToken = aliasFirstToken(normalizedPhrase);
    if (!firstToken) {
      continue;
    }
    add({
      origin: 'REGION_NAME',
      alias: null,
      region,
      community: region.type === RegionType.COMMUNITY ? region : null,
      state: resolveState(region, regionsById),
      country: resolveCountry(region, regionsById),
      administrative: chains.get(region.id),
      normalizedPhrase,
      firstToken,
    });
  }

  return { byFirstToken, regionsById };
}

export function matchLocationAliases(
  index: LocationAliasIndexSnapshot,
  normalizedText: string,
): IndexedLocationPhrase[] {
  const haystack = normalizedText;
  const seen = new Set<string>();
  const matches: IndexedLocationPhrase[] = [];
  const isKnownLocationPhrase = (phrase: string): boolean =>
    (index.byFirstToken.get(phrase) ?? []).some(
      (candidate) => candidate.normalizedPhrase === phrase,
    );
  for (const token of tokenizeLocationText(haystack)) {
    const candidates = index.byFirstToken.get(token);
    if (!candidates) {
      continue;
    }
    for (const candidate of candidates) {
      const key = `${candidate.origin}|${candidate.normalizedPhrase}|${candidate.region.id}`;
      if (seen.has(key)) {
        continue;
      }
      if (
        findLocationPhraseSpans(
          haystack,
          candidate.normalizedPhrase,
          isKnownLocationPhrase,
        ).length === 0
      ) {
        continue;
      }
      seen.add(key);
      matches.push(candidate);
    }
  }
  return matches;
}

export function resolveDefaultStateId(
  defaultRegionId: string | null,
  index: LocationAliasIndexSnapshot,
): string | null {
  if (!defaultRegionId) {
    return null;
  }
  const region = index.regionsById.get(defaultRegionId);
  if (!region) {
    return null;
  }
  if (region.type === RegionType.STATE) {
    return region.id;
  }
  if (region.type === RegionType.COMMUNITY && region.parentId) {
    return region.parentId;
  }
  return resolveState(region, index.regionsById)?.id ?? null;
}

export function mentionedAdminUnits(
  normalizedText: string,
  hits: IndexedLocationPhrase[],
): { stateNames: string[]; districtNames: string[] } {
  const stateNames = new Set<string>();
  const districtNames = new Set<string>();
  for (const hit of hits) {
    if (stateMentioned(normalizedText, hit.state) && hit.state) {
      stateNames.add(hit.state.name);
    }
    const districtName = hit.region.districtName;
    if (districtName && districtMentioned(normalizedText, districtName)) {
      districtNames.add(districtName);
    }
  }
  return {
    stateNames: [...stateNames],
    districtNames: [...districtNames],
  };
}

function resolveState(
  region: Region,
  regionsById: Map<string, Region>,
): Region | null {
  if (region.type === RegionType.COUNTRY) {
    return null;
  }
  if (region.type === RegionType.STATE) {
    return region;
  }
  if (!region.parentId) {
    return null;
  }
  const parent = regionsById.get(region.parentId);
  if (!parent) {
    return null;
  }
  if (parent.type === RegionType.STATE) {
    return parent;
  }
  return resolveState(parent, regionsById);
}

function resolveCountry(
  region: Region,
  regionsById: Map<string, Region>,
): Region | null {
  if (region.type === RegionType.COUNTRY) {
    return region;
  }
  const state = resolveState(region, regionsById);
  if (state?.parentId) {
    const parent = regionsById.get(state.parentId);
    if (parent?.type === RegionType.COUNTRY) {
      return parent;
    }
  }
  if (region.parentId) {
    const parent = regionsById.get(region.parentId);
    if (parent?.type === RegionType.COUNTRY) {
      return parent;
    }
  }
  return null;
}
