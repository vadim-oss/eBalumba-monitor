import { LocationMentionRole } from '../../common/enums';
import {
  findPhraseSpans,
  normalizeAliasPhrase,
} from '../../geo/location-alias-phrase';
import type { LocationMentionOccurrence } from './location-mentions';
import { splitStrongTextSegments } from './text-segments';
import {
  languageDictionary,
  type LanguageDictionary,
} from '../dictionaries/language-dictionary';
import {
  applyFirstMatchingRule,
  firstMatchingRule,
} from '../../common/rule-table';
import {
  EFFECTIVE_ROLE_RULES,
  LocationMentionRoleSource,
  ROUTE_PATTERN_RULES,
  SEGMENT_ROLE_RULES,
  type MarkerKind,
  type RoleSpan,
  type RouteMarker,
  type SegmentRoles,
} from './location-mention-roles.rules';

export { LocationMentionRoleSource } from './location-mention-roles.rules';

interface RoleVocabulary {
  markers: Array<{ phrase: string; kind: MarkerKind; bare: boolean }>;
  motion: string[];
  compass: Set<string>;
  connectors: string[];
}

const vocabularyCache = new WeakMap<LanguageDictionary, RoleVocabulary>();

/**
 * Route words from the dictionary: `from` marks ORIGIN, `via`/`through`/
 * `past` VIA, `toward`/`heading to` TARGET. Bare prepositions (`at`, `in`,
 * `to`, `near`) also mark TARGET and crossing words (`across`) depend on the
 * route (`ROUTE_WORD_ROLE_RULES`); neither is route evidence on its own.
 */
function roleVocabulary(): RoleVocabulary {
  const dictionary = languageDictionary();
  const cached = vocabularyCache.get(dictionary);
  if (cached) {
    return cached;
  }
  const roles = dictionary.locationRoles;
  const marker = (kind: MarkerKind, bare: boolean) => (phrase: string) => ({
    phrase,
    kind,
    bare,
  });
  const vocabulary: RoleVocabulary = {
    markers: [
      ...roles.origin.map(marker('ORIGIN', false)),
      ...roles.via.map(marker('VIA', false)),
      ...roles.target.map(marker('TARGET', false)),
      ...roles.bareTarget.map(marker('TARGET', true)),
      ...roles.crossing.map(marker('CROSSING', true)),
    ],
    motion: dictionary.motionVerbs,
    compass: new Set(
      dictionary.compassDirections.flatMap((entry) => entry.phrases),
    ),
    connectors: dictionary.directionConnectors,
  };
  vocabularyCache.set(dictionary, vocabulary);
  return vocabulary;
}

/** A compass word (`north`, `ne`) names a direction, never a place. */
export function isCompassDirectionPhrase(normalizedPhrase: string): boolean {
  return roleVocabulary().compass.has(normalizedPhrase);
}

/**
 * Assigns each mention its route role, segment by segment. A mention no rule
 * could decide keeps `roleSource` UNSET and no role, for the LLM to decide.
 */
export function assignLocationMentionRoles(
  text: string,
  mentions: LocationMentionOccurrence[],
): LocationMentionOccurrence[] {
  if (mentions.length === 0) {
    return [];
  }

  const segments = splitStrongTextSegments(text);
  if (segments.length === 0) {
    return assignRolesWithinText(text, mentions);
  }

  const assigned: LocationMentionOccurrence[] = [];
  const used = new Set<string>();
  for (const segment of segments) {
    const segmentMentions = mentions.filter(
      (mention) =>
        mention.start >= segment.start && mention.start < segment.end,
    );
    const local = assignRolesWithinText(
      segment.text,
      segmentMentions.map((mention) => ({
        ...mention,
        start: mention.start - segment.start,
        end: mention.end - segment.start,
      })),
    );
    for (const mention of local) {
      const restored = {
        ...mention,
        start: mention.start + segment.start,
        end: mention.end + segment.start,
      };
      assigned.push(restored);
      used.add(mentionKey(restored));
    }
  }
  for (const mention of mentions) {
    if (used.has(mentionKey(mention))) {
      continue;
    }
    assigned.push({
      ...mention,
      role: LocationMentionRole.TARGET,
      roleSource: LocationMentionRoleSource.DEFAULT,
    });
  }
  return assigned.sort((left, right) => left.start - right.start);
}

function mentionKey(mention: LocationMentionOccurrence): string {
  return `${mention.start}:${mention.end}:${mention.normalizedPhrase}`;
}

/** Roles inside one strong segment, decided by `SEGMENT_ROLE_RULES`. */
function assignRolesWithinText(
  text: string,
  mentions: LocationMentionOccurrence[],
): SegmentRoles {
  if (mentions.length === 0) {
    return [];
  }
  const markers = collectRouteMarkers(text, mentions);
  const hasRouteFeatures = hasRouteOrMotionFeatures(text, markers);
  return applyFirstMatchingRule(SEGMENT_ROLE_RULES, {
    mentions,
    markers,
    hasRouteFeatures,
    spans: hasRouteFeatures ? parseRouteSpans(mentions, markers) : null,
  });
}

/** Final role of a claim's mention given the LLM's role (`EFFECTIVE_ROLE_RULES`). */
export function resolveEffectiveLocationRole(
  mention: LocationMentionOccurrence | null | undefined,
  llmRole: LocationMentionRole | undefined,
): { role: LocationMentionRole | null; conflict: boolean } {
  return applyFirstMatchingRule(EFFECTIVE_ROLE_RULES, { mention, llmRole });
}

function collectRouteMarkers(
  text: string,
  mentions: readonly LocationMentionOccurrence[],
): RouteMarker[] {
  const found: RouteMarker[] = [];
  for (const marker of roleVocabulary().markers) {
    for (const span of findPhraseSpans(text, marker.phrase)) {
      found.push({
        kind: marker.kind,
        start: span.start,
        end: span.end,
        text: marker.phrase,
        bare: marker.bare,
      });
    }
  }
  const deduped = dedupeOverlappingMarkers(found);
  return deduped.filter(
    (marker) => !isCompassBoundMarker(text, marker, mentions),
  );
}

function dedupeOverlappingMarkers(markers: RouteMarker[]): RouteMarker[] {
  const sorted = [...markers].sort((left, right) => {
    if (left.start !== right.start) {
      return left.start - right.start;
    }
    return right.end - right.start - (left.end - left.start);
  });
  const kept: RouteMarker[] = [];
  for (const marker of sorted) {
    if (
      kept.some((item) => item.start < marker.end && marker.start < item.end)
    ) {
      continue;
    }
    kept.push(marker);
  }
  return kept.sort((left, right) => left.start - right.start);
}

/**
 * `from the north`, `to the east`: the marker introduces a compass side, not
 * a place, unless the compass word starts a location name (`from North
 * Bank`).
 */
function isCompassBoundMarker(
  text: string,
  marker: RouteMarker,
  mentions: readonly LocationMentionOccurrence[],
): boolean {
  if (marker.kind !== 'ORIGIN' && !marker.bare) {
    return false;
  }
  const token = nextToken(text, marker.end);
  if (!token || !isCompassDirectionPhrase(token.text)) {
    return false;
  }
  return !mentions.some((mention) => mention.start === token.start);
}

/** The next word after `from`, skipping connector words (`the`). */
function nextToken(
  text: string,
  from: number,
): { text: string; start: number } | null {
  const connectors = new Set(roleVocabulary().connectors);
  const pattern = /[\p{L}\p{N}'-]+/gu;
  pattern.lastIndex = from;
  for (const match of text.matchAll(pattern)) {
    const word = normalizeAliasPhrase(match[0]);
    if (!connectors.has(word)) {
      return { text: word, start: match.index };
    }
  }
  return null;
}

function hasRouteOrMotionFeatures(
  text: string,
  markers: RouteMarker[],
): boolean {
  if (
    markers.some((marker) => marker.kind === 'ORIGIN' || marker.kind === 'VIA')
  ) {
    return true;
  }
  if (markers.some((marker) => marker.kind === 'TARGET' && !marker.bare)) {
    return true;
  }
  return roleVocabulary().motion.some((phrase) => {
    const spans = findPhraseSpans(text, phrase);
    return spans.some(
      (span) =>
        !markers.some(
          (marker) => marker.start <= span.start && span.start < marker.end,
        ),
    );
  });
}

/** Spans of the first route shape in `ROUTE_PATTERN_RULES` that fits. */
function parseRouteSpans(
  mentions: LocationMentionOccurrence[],
  markers: RouteMarker[],
): RoleSpan[] | null {
  const context = { mentions, markers };
  return (
    firstMatchingRule(ROUTE_PATTERN_RULES, context)?.apply(context) ?? null
  );
}
