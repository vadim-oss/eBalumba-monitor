import { RegionType } from '../common/enums';
import type { IndexedLocationPhrase } from './location-alias-index';

/**
 * Seniority of a location candidate when several regions share one phrase:
 *
 * 1. a state, district or country, an official region name, or a city/town that
 *    is its community's center;
 * 2. any other city/town;
 * 3. a community center of village/hamlet or unknown type;
 * 4. any other settlement alias.
 */
export type LocationTier = 1 | 2 | 3 | 4;

const CITY_OR_TOWN = new Set(['city', 'town']);

export interface LocationTierContext {
  /** States in a bracket right after the mention: `Calderwick (Southport)`. Narrow strictly. */
  mentionedStateIds: readonly string[];
  /** State of the nearest header line (`Southport:`). Narrows softly. */
  headerStateIds?: readonly string[];
  /** The source's default state; used only without a bracket or header. Narrows softly. */
  defaultStateId: string | null;
}

export type LocationTierSelection =
  | {
      status: 'RESOLVED';
      tier: LocationTier;
      candidate: IndexedLocationPhrase;
    }
  | {
      status: 'AMBIGUOUS';
      tier: LocationTier;
      candidates: IndexedLocationPhrase[];
    }
  | {
      status: 'NO_CANDIDATE';
      reason: 'NO_CANDIDATES' | 'NONE_IN_MENTIONED_STATE';
    };

export function locationTierOf(candidate: IndexedLocationPhrase): LocationTier {
  const type = candidate.region.type;
  if (
    type === RegionType.STATE ||
    type === RegionType.COUNTRY ||
    type === RegionType.DISTRICT ||
    candidate.origin === 'REGION_NAME'
  ) {
    return 1;
  }
  const placeType = candidate.alias?.settlementPlaceType ?? null;
  const isCenter = candidate.alias?.isCommunityCenter === true;
  const isCityOrTown = placeType != null && CITY_OR_TOWN.has(placeType);
  if (isCenter && isCityOrTown) {
    return 1;
  }
  if (isCityOrTown) {
    return 2;
  }
  return isCenter ? 3 : 4;
}

/**
 * Chooses among the candidates of one location phrase. Context narrows first:
 * a bracket state strictly; a header or default state softly — its own
 * tier-1 candidate wins, and without one the tier-1 candidates of other
 * states stay. Then the most senior non-empty tier decides; inside tier 1 a
 * state or official name ranks above a city, a city above a town. One region
 * resolves, several stay ambiguous without falling through to a lower tier,
 * and two community centers of one name in one state stay ambiguous whatever
 * their place types. Pure; the caller passes candidates of a single mention,
 * not the qualifier mention itself.
 */
export function selectLocationByTier(
  candidates: readonly IndexedLocationPhrase[],
  context: LocationTierContext,
): LocationTierSelection {
  const byRegion = bestCandidatePerRegion(candidates);
  if (byRegion.length === 0) {
    return { status: 'NO_CANDIDATE', reason: 'NO_CANDIDATES' };
  }

  let pool = byRegion;
  const headerStateIds = context.headerStateIds ?? [];
  if (context.mentionedStateIds.length > 0) {
    pool = inStates(byRegion, context.mentionedStateIds);
    if (pool.length === 0) {
      return { status: 'NO_CANDIDATE', reason: 'NONE_IN_MENTIONED_STATE' };
    }
  } else if (headerStateIds.length > 0) {
    pool = narrowSoftly(byRegion, headerStateIds);
    if (pool.length === 0) {
      return { status: 'NO_CANDIDATE', reason: 'NONE_IN_MENTIONED_STATE' };
    }
  } else if (context.defaultStateId) {
    const fromDefault = narrowSoftly(byRegion, [context.defaultStateId]);
    if (fromDefault.length > 0) {
      pool = fromDefault;
    }
  }

  const tier = Math.min(...pool.map((item) => item.tier)) as LocationTier;
  let top = pool.filter((item) => item.tier === tier);
  if (tier === 1) {
    const rank = Math.min(...top.map((item) => tierOneRank(item.candidate)));
    top = top.filter((item) => tierOneRank(item.candidate) === rank);
  }
  if (top.length === 1) {
    const namesakeCenters = sameStateCenters(top[0].candidate, pool);
    if (namesakeCenters.length > 0) {
      return {
        status: 'AMBIGUOUS',
        tier,
        candidates: [top[0].candidate, ...namesakeCenters],
      };
    }
    return { status: 'RESOLVED', tier, candidate: top[0].candidate };
  }
  return {
    status: 'AMBIGUOUS',
    tier,
    candidates: top.map((item) => item.candidate),
  };
}

type RankedCandidate = { candidate: IndexedLocationPhrase; tier: LocationTier };

function inStates(
  items: RankedCandidate[],
  stateIds: readonly string[],
): RankedCandidate[] {
  const states = new Set(stateIds);
  return items.filter((item) => {
    const stateId = stateIdOf(item.candidate);
    return (
      isStateLevel(item.candidate) || (stateId != null && states.has(stateId))
    );
  });
}

/**
 * Soft narrowing (header, default state): the state's own candidates when
 * one of them is tier 1 or no other state has a tier-1 candidate; otherwise
 * the tier-1 candidates of other states stay as well.
 */
function narrowSoftly(
  items: RankedCandidate[],
  stateIds: readonly string[],
): RankedCandidate[] {
  const inside = inStates(items, stateIds);
  if (inside.some((item) => item.tier === 1)) {
    return inside;
  }
  const outsideTierOne = items.filter(
    (item) => item.tier === 1 && !inside.includes(item),
  );
  return [...inside, ...outsideTierOne];
}

/** Inside tier 1: a state, country or official name, then a city, then a town. */
function tierOneRank(candidate: IndexedLocationPhrase): number {
  if (
    isStateLevel(candidate) ||
    candidate.region.type === RegionType.DISTRICT ||
    candidate.origin === 'REGION_NAME'
  ) {
    return 0;
  }
  return candidate.alias?.settlementPlaceType === 'city' ? 1 : 2;
}

/** Other community centers of the same phrase in the chosen center's state. */
function sameStateCenters(
  chosen: IndexedLocationPhrase,
  pool: RankedCandidate[],
): IndexedLocationPhrase[] {
  const stateId = stateIdOf(chosen);
  if (chosen.alias?.isCommunityCenter !== true || stateId == null) {
    return [];
  }
  return pool
    .map((item) => item.candidate)
    .filter(
      (candidate) =>
        candidate.region.id !== chosen.region.id &&
        candidate.alias?.isCommunityCenter === true &&
        stateIdOf(candidate) === stateId,
    );
}

/** A state mention of the message: its span and the state it names. */
export interface StateMentionSpan {
  start: number;
  end: number;
  stateId: string;
}

/**
 * States that qualify one mention: a bracket right after it —
 * `Calderwick (Southport)` — or the nearest header line before it —
 * `Southport:`, `Highmoor -`. Other state mentions of the message (targets such
 * as `heading toward Lakeshire`) do not narrow it.
 */
export function qualifyingStates(
  text: string,
  mention: { start: number; end: number },
  stateMentions: readonly StateMentionSpan[],
): { bracketStateIds: string[]; headerStateIds: string[] } {
  const bracket = new Set<string>();
  for (const state of stateMentions) {
    if (
      state.start >= mention.end &&
      /^\s*\(\s*$/u.test(text.slice(mention.end, state.start)) &&
      /^\s*\)/u.test(text.slice(state.end))
    ) {
      bracket.add(state.stateId);
    }
  }
  const header = [...stateMentions]
    .filter((state) => state.end <= mention.start && isHeader(text, state))
    .sort((left, right) => right.start - left.start)[0];
  return {
    bracketStateIds: [...bracket],
    headerStateIds: header ? [header.stateId] : [],
  };
}

/** A state mention that opens its line and is followed by `:` or a dash. */
function isHeader(
  text: string,
  state: { start: number; end: number },
): boolean {
  const lineStart = text.lastIndexOf('\n', state.start - 1) + 1;
  return (
    !/[\p{L}\p{N}]/u.test(text.slice(lineStart, state.start)) &&
    /^\s*[:\-–—]/u.test(text.slice(state.end))
  );
}

/** One entry per region: the same region found by several phrases keeps its best tier. */
function bestCandidatePerRegion(
  candidates: readonly IndexedLocationPhrase[],
): Array<{ candidate: IndexedLocationPhrase; tier: LocationTier }> {
  const byRegion = new Map<
    string,
    { candidate: IndexedLocationPhrase; tier: LocationTier }
  >();
  for (const candidate of candidates) {
    const tier = locationTierOf(candidate);
    const current = byRegion.get(candidate.region.id);
    if (!current || tier < current.tier) {
      byRegion.set(candidate.region.id, { candidate, tier });
    }
  }
  return [...byRegion.values()];
}

/**
 * A state or country is never inside another state: `Arcadia City` stays a
 * candidate under the header `Lakeshire:`. Narrowing applies to places within
 * states only.
 */
function isStateLevel(candidate: IndexedLocationPhrase): boolean {
  return (
    candidate.region.type === RegionType.STATE ||
    candidate.region.type === RegionType.COUNTRY
  );
}

/** The state of a candidate: its proven chain first, then the index's state. */
function stateIdOf(candidate: IndexedLocationPhrase): string | null {
  const chain = candidate.administrative;
  if (chain?.ok) {
    return chain.stateAncestorId;
  }
  return candidate.state?.id ?? null;
}
