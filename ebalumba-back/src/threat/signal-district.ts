import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import { RegionType } from '../common/enums';
import { normalizeApostrophes } from '../geo/region-name';
import type { LocationResolutionSelection } from '../processing/location-resolution';

export interface DistrictLookupRegion {
  id: string;
  type: RegionType;
  parentId: string | null;
  districtId?: string | null;
}

/**
 * The district of a claim's place: a community claim takes its community's
 * district; a state-level claim takes the district the message's location
 * resolution selected for exactly this mention (the claim keeps only the
 * state of a district). Anything unclear gives null.
 */
export function claimDistrictId(input: {
  claim: Pick<ResolvedClaim, 'location' | 'locationMention'>;
  selected: readonly LocationResolutionSelection[];
  regionsById: ReadonlyMap<string, DistrictLookupRegion>;
}): string | null {
  const { location, locationMention } = input.claim;
  if (location.communityId) {
    return input.regionsById.get(location.communityId)?.districtId ?? null;
  }
  if (!location.stateId) {
    return null;
  }
  const mention = normalizePhrase(locationMention.text ?? '');
  if (!mention) {
    return null;
  }
  const districtIds = new Set(
    input.selected
      .filter((selection) => {
        const region = input.regionsById.get(selection.regionId);
        if (
          region?.type !== RegionType.DISTRICT ||
          region.parentId !== location.stateId
        ) {
          return false;
        }
        const phrase = normalizePhrase(selection.phrase);
        return phrase.length > 0 && containsPhrase(mention, phrase);
      })
      .map((selection) => selection.regionId),
  );
  return districtIds.size === 1 ? [...districtIds][0] : null;
}

function normalizePhrase(value: string): string {
  return normalizeApostrophes(value)
    .toLocaleLowerCase('en-US')
    .replace(/\s+/gu, ' ')
    .trim();
}

function containsPhrase(text: string, phrase: string): boolean {
  if (text === phrase) {
    return true;
  }
  const index = text.indexOf(phrase);
  if (index < 0) {
    return false;
  }
  const before = text[index - 1];
  const after = text[index + phrase.length];
  return !isWordChar(before) && !isWordChar(after);
}

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && /[\p{L}\p{N}'-]/u.test(char);
}
