import type { LocationAliasIndexSnapshot } from '../../geo/location-alias-index';
import type { LocationMentionOccurrence } from '../claims/location-mentions';
import { lookupLocationAliases } from '../nodes/lookup-aliases.node';
import { normalizeMessageText } from '../nodes/normalize-message.node';

/**
 * Location mentions of a text as the pipeline's normalize, alias and role
 * steps find them, over an in-memory alias index snapshot (no DB, no graph).
 */
export function lookupMentionsFromSnapshot(input: {
  snapshot: LocationAliasIndexSnapshot;
  text: string;
  sourceId: string;
  defaultRegionId: string | null;
}): LocationMentionOccurrence[] {
  return lookupLocationAliases({
    snapshot: input.snapshot,
    normalizedText: normalizeMessageText(input.text).normalizedText,
    sourceId: input.sourceId,
    defaultRegionId: input.defaultRegionId,
  }).mentions;
}

export function mentionCandidatesJson(
  mention: LocationMentionOccurrence,
): Array<{
  regionId: string;
  regionType: string;
  regionName: string | null;
}> {
  return mention.candidates.map((hit) => ({
    regionId: hit.region.id,
    regionType: hit.region.type,
    regionName: hit.region.name,
  }));
}

export function resolvedRegionIdOf(
  mention: LocationMentionOccurrence,
): string | null {
  if (mention.resolvedHit) {
    return mention.resolvedHit.region.id;
  }
  if (mention.candidates.length === 1) {
    return mention.candidates[0]?.region.id ?? null;
  }
  return null;
}
