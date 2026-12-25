import { RegionType } from '../common/enums';
import type { LocationAlias } from './entities/location-alias.entity';
import type { Region } from './entities/region.entity';
import type {
  AliasDisambiguationInput,
  IndexedLocationPhrase,
} from './location-alias-index';
import {
  qualifyingStates,
  selectLocationByTier,
  type StateMentionSpan,
} from './location-tier-selection';
import {
  findLocationPhraseSpans,
  phraseMatchesText,
} from './location-alias-phrase';
import { normalizeRegionName } from './region-name';

type PhraseSpan = ReturnType<typeof findLocationPhraseSpans>[number];

interface TierContext {
  text: string;
  spansOf: (phrase: string) => PhraseSpan[];
  stateSpans: StateMentionSpan[];
  defaultStateId: string | null;
}

export function disambiguateLocationAliases(input: AliasDisambiguationInput): {
  resolved: IndexedLocationPhrase[];
  ambiguous: IndexedLocationPhrase[];
} {
  const groups = new Map<string, IndexedLocationPhrase[]>();
  for (const match of input.matches) {
    if (!scopeAllows(match, input)) {
      continue;
    }
    const list = groups.get(match.normalizedPhrase) ?? [];
    list.push(match);
    groups.set(match.normalizedPhrase, list);
  }

  const trustedStateIds = new Set(input.trustedStateIds ?? []);
  for (const group of groups.values()) {
    const unique = uniqueByRegion(group);
    if (unique.length === 1 && unique[0].region.type === RegionType.STATE) {
      trustedStateIds.add(unique[0].region.id);
    }
  }

  const withTrusted: AliasDisambiguationInput = {
    ...input,
    trustedStateIds: [...trustedStateIds],
  };

  const resolved: IndexedLocationPhrase[] = [];
  const unresolvedGroups: IndexedLocationPhrase[][] = [];
  for (const group of groups.values()) {
    const chosen = uniqueByRegion(chooseGroup(group, withTrusted));
    if (chosen.length === 1) {
      resolved.push(chosen[0]);
    } else {
      unresolvedGroups.push(chosen);
    }
  }
  const byTier = breakTiesByTier(unresolvedGroups, resolved, input);
  return {
    resolved: [...byTier.kept, ...byTier.resolved],
    ambiguous: byTier.ambiguous,
  };
}

/**
 * Groups the rules above leave with several regions are decided by the
 * location tiers: a bracket state after the phrase (`Millbrook (Highmoor)`)
 * narrows strictly, the nearest header state softly, then the most senior
 * tier wins. States named in the message, resolved above or by tiers alone,
 * are the qualifiers. Groups the tiers do not resolve stay ambiguous
 * unchanged. A place the bracket or header rules out entirely (a village
 * name qualified by a state it does not lie in) is dropped instead.
 */
function breakTiesByTier(
  groups: IndexedLocationPhrase[][],
  resolved: IndexedLocationPhrase[],
  input: AliasDisambiguationInput,
): {
  kept: IndexedLocationPhrase[];
  resolved: IndexedLocationPhrase[];
  ambiguous: IndexedLocationPhrase[];
} {
  const text = input.normalizedText;
  const matched = new Set(input.matches.map((item) => item.normalizedPhrase));
  const spansOf = (phrase: string) =>
    findLocationPhraseSpans(text, phrase, (part) => matched.has(part));
  const ctx: TierContext = {
    text,
    spansOf,
    stateSpans: collectStateSpans(groups, resolved, spansOf),
    defaultStateId: input.defaultStateId,
  };

  const kept = resolved.filter((hit) => {
    if (hit.region.type === RegionType.STATE) {
      return true;
    }
    return !isRuledOut(selectByTier([hit], ctx));
  });
  const chosen: IndexedLocationPhrase[] = [];
  const ambiguous: IndexedLocationPhrase[] = [];
  for (const group of groups) {
    const result = selectByTier(group, ctx);
    if (result?.selection.status === 'RESOLVED') {
      chosen.push(result.selection.candidate);
      continue;
    }
    if (!isRuledOut(result)) {
      ambiguous.push(...group);
    }
  }
  return { kept, resolved: chosen, ambiguous };
}

/** Spans of the states resolved above or resolved by the tiers alone. */
function collectStateSpans(
  groups: IndexedLocationPhrase[][],
  resolved: IndexedLocationPhrase[],
  spansOf: (phrase: string) => PhraseSpan[],
): StateMentionSpan[] {
  const states = resolved.filter((hit) => hit.region.type === RegionType.STATE);
  for (const group of groups) {
    const alone = selectLocationByTier(group, {
      mentionedStateIds: [],
      defaultStateId: null,
    });
    if (
      alone.status === 'RESOLVED' &&
      alone.candidate.region.type === RegionType.STATE
    ) {
      states.push(alone.candidate);
    }
  }
  return states.flatMap((hit) =>
    spansOf(hit.normalizedPhrase).map((span) => ({
      ...span,
      stateId: hit.region.id,
    })),
  );
}

function selectByTier(group: IndexedLocationPhrase[], ctx: TierContext) {
  const span = ctx.spansOf(group[0].normalizedPhrase)[0];
  if (!span) {
    return null;
  }
  const qualifiers = qualifyingStates(
    ctx.text,
    span,
    ctx.stateSpans.filter(
      (state) => state.end <= span.start || state.start >= span.end,
    ),
  );
  return {
    qualified:
      qualifiers.bracketStateIds.length > 0 ||
      qualifiers.headerStateIds.length > 0,
    selection: selectLocationByTier(group, {
      mentionedStateIds: qualifiers.bracketStateIds,
      headerStateIds: qualifiers.headerStateIds,
      defaultStateId: ctx.defaultStateId,
    }),
  };
}

function isRuledOut(result: ReturnType<typeof selectByTier>): boolean {
  return (
    result?.qualified === true && result.selection.status === 'NO_CANDIDATE'
  );
}

function uniqueByRegion(
  group: IndexedLocationPhrase[],
): IndexedLocationPhrase[] {
  const byRegion = new Map<string, IndexedLocationPhrase>();
  for (const item of group) {
    const existing = byRegion.get(item.region.id);
    if (!existing || (item.origin === 'ALIAS' && existing.origin !== 'ALIAS')) {
      byRegion.set(item.region.id, item);
    }
  }
  return [...byRegion.values()];
}

function chooseGroup(
  group: IndexedLocationPhrase[],
  input: AliasDisambiguationInput,
): IndexedLocationPhrase[] {
  const unique = uniqueByRegion(group);
  if (unique.length === 1) {
    return unique;
  }

  const mentioned = unique.filter(
    (item) =>
      stateMentioned(input.normalizedText, item.state) ||
      districtMentioned(input.normalizedText, item.region.districtName),
  );
  if (mentioned.length === 1) {
    return mentioned;
  }
  if (mentioned.length > 1) {
    const withDistrict = mentioned.filter((item) =>
      districtMentioned(input.normalizedText, item.region.districtName),
    );
    return withDistrict.length === 1 ? withDistrict : mentioned;
  }

  const trustedStateIds = [
    ...(input.trustedStateIds ?? []),
    input.defaultStateId,
  ].filter((value): value is string => Boolean(value));
  if (trustedStateIds.length > 0) {
    const trusted = new Set(trustedStateIds);
    const fromTrusted = unique.filter(
      (item) => item.state !== null && trusted.has(item.state.id),
    );
    if (fromTrusted.length === 1) {
      return fromTrusted;
    }
    if (fromTrusted.length > 1 && fromTrusted.length < unique.length) {
      return fromTrusted;
    }
  }

  return unique;
}

function scopeAllows(
  match: IndexedLocationPhrase,
  input: AliasDisambiguationInput,
): boolean {
  const alias = match.alias;
  if (!alias) {
    return true;
  }
  if (alias.scopeSourceId && alias.scopeSourceId !== input.sourceId) {
    return false;
  }
  if (!alias.scopeStateName && !alias.scopeDistrictName) {
    return true;
  }
  return regionScopeAllows(alias, match, input);
}

/** A state- or district-scoped alias needs its scope named or defaulted. */
function regionScopeAllows(
  alias: LocationAlias,
  match: IndexedLocationPhrase,
  input: AliasDisambiguationInput,
): boolean {
  const stateCore = alias.scopeStateName
    ? normalizeRegionName(alias.scopeStateName)
    : '';
  const districtCore = alias.scopeDistrictName
    ? normalizeRegionName(alias.scopeDistrictName)
    : '';
  const defaultMatchesState =
    Boolean(stateCore) && defaultStateNamed(match, input, stateCore);
  if (
    districtCore &&
    (districtMentioned(input.normalizedText, districtCore) ||
      defaultMatchesState)
  ) {
    return true;
  }
  return (
    Boolean(stateCore) &&
    (phraseMatchesText(input.normalizedText, stateCore) || defaultMatchesState)
  );
}

function defaultStateNamed(
  match: IndexedLocationPhrase,
  input: AliasDisambiguationInput,
  stateCore: string,
): boolean {
  return (
    match.state !== null &&
    input.defaultStateId === match.state.id &&
    normalizeRegionName(match.state.name) === stateCore
  );
}

/** The state's name appears in the text as a whole phrase. */
export function stateMentioned(
  normalizedText: string,
  state: Region | null,
): boolean {
  return (
    state !== null &&
    phraseMatchesText(normalizedText, normalizeRegionName(state.name))
  );
}

/** The district's full name (`Harbour District`) appears in the text. */
export function districtMentioned(
  normalizedText: string,
  districtName: string | null | undefined,
): boolean {
  return (
    Boolean(districtName) &&
    phraseMatchesText(normalizedText, normalizeRegionName(districtName ?? ''))
  );
}
