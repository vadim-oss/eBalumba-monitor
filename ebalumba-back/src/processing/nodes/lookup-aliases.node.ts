import { Injectable } from '@nestjs/common';
import { ProcessingState } from '../state/processing-state';
import { ResolutionMethod } from '../../common/enums';
import { LocationAliasIndexService } from '../../geo/location-alias-index.service';
import { dropCoveredLocationMatches } from '../../geo/drop-covered-location-matches';
import {
  disambiguateLocationAliases,
  matchLocationAliases,
  resolveDefaultStateId,
  type IndexedLocationPhrase,
  type LocationAliasIndexSnapshot,
} from '../../geo/location-alias-index';
import {
  buildLocationMentions,
  type LocationMentionOccurrence,
} from '../claims/location-mentions';
import {
  assignLocationMentionRoles,
  isCompassDirectionPhrase,
} from '../claims/location-mention-roles';
import { normalizeMessageText } from './normalize-message.node';
import { PipelineNodeBase } from './pipeline-node';

export interface LocationAliasLookup {
  resolved: IndexedLocationPhrase[];
  ambiguous: IndexedLocationPhrase[];
  mentions: LocationMentionOccurrence[];
}

/**
 * The alias step over a normalized text: alias matches without compass
 * phrases, disambiguated against the default region and the source, and the
 * location mentions with their roles. Pure over an index snapshot, so the
 * node, reply-context lookups and offline tooling share one definition.
 */
export function lookupLocationAliases(input: {
  snapshot: LocationAliasIndexSnapshot;
  normalizedText: string;
  sourceId: string;
  defaultRegionId: string | null;
}): LocationAliasLookup {
  const { snapshot, normalizedText } = input;
  const matches = dropCoveredLocationMatches(
    normalizedText,
    matchLocationAliases(snapshot, normalizedText).filter(
      (item) => !isCompassDirectionPhrase(item.normalizedPhrase),
    ),
  );
  const { resolved, ambiguous } = disambiguateLocationAliases({
    matches,
    normalizedText,
    defaultStateId: resolveDefaultStateId(input.defaultRegionId, snapshot),
    sourceId: input.sourceId,
  });
  const built = buildLocationMentions({
    haystack: normalizedText,
    resolved,
    ambiguous,
  });
  return {
    resolved,
    ambiguous,
    mentions: assignLocationMentionRoles(normalizedText, built),
  };
}

@Injectable()
export class LookupAliasesNode extends PipelineNodeBase {
  readonly name = 'lookupAliases';

  constructor(private readonly aliasIndex: LocationAliasIndexService) {
    super();
  }

  async execute(state: ProcessingState): Promise<ProcessingState> {
    const { resolved, ambiguous, mentions } = lookupLocationAliases({
      snapshot: await this.aliasIndex.getSnapshot(),
      normalizedText: state.normalization.text,
      sourceId: state.message.raw.sourceId,
      defaultRegionId: state.message.defaultRegionId,
    });

    state.location.hits = resolved;
    state.location.ambiguousHits = ambiguous;
    state.location.aliasHits = resolved.flatMap((item) =>
      item.alias ? [item.alias] : [],
    );
    state.location.ambiguousAliasHits = ambiguous.flatMap((item) =>
      item.alias ? [item.alias] : [],
    );
    state.extraction.locationMentions = mentions;

    if (
      state.location.aliasHits.length > 0 &&
      !state.extraction.deterministic
    ) {
      state.decision.resolutionMethod = ResolutionMethod.ALIAS;
    }

    return state;
  }

  async lookupMentions(input: {
    text: string;
    sourceId: string;
    defaultRegionId: string | null;
  }): Promise<LocationMentionOccurrence[]> {
    return lookupLocationAliases({
      snapshot: await this.aliasIndex.getSnapshot(),
      normalizedText: normalizeMessageText(input.text).normalizedText,
      sourceId: input.sourceId,
      defaultRegionId: input.defaultRegionId,
    }).mentions;
  }
}
