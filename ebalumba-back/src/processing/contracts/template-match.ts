import {
  MovementDirection,
  RegionType,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import type { LocationMentionOccurrence } from '../claims/location-mentions';
import type {
  PhraseMapping,
  TemplatePlaceholder,
} from './parser-config.schema';
import { tokenizeTemplate } from './parser-config.schema';
import { isDecorationGrapheme, skipGraphemes } from '../semantic/source-emoji';

export interface DirectionPhraseMapping {
  phrases: string[];
  direction: MovementDirection;
}

export interface SlotCapture {
  placeholder: TemplatePlaceholder;
  start: number;
  end: number;
  text: string;
  mention?: LocationMentionOccurrence;
  phrase?: PhraseMapping;
  direction?: MovementDirection;
}

export interface TemplateMatch {
  start: number;
  end: number;
  slots: SlotCapture[];
}

export interface MatchContext {
  mentions: LocationMentionOccurrence[];
  threatPhrases: PhraseMapping[];
  actionPhrases: PhraseMapping[];
  shelterPhrases: string[];
  directionPhrases: DirectionPhraseMapping[];
}

export function skipSpaceAndDecoration(
  text: string,
  pos: number,
  end: number,
): number {
  return skipGraphemes(
    text,
    pos,
    end,
    (grapheme) => grapheme === ' ' || isDecorationGrapheme(grapheme),
  );
}

export function remainingAlnumLength(
  text: string,
  start: number,
  end: number,
): number {
  let count = 0;
  for (const char of text.slice(start, end)) {
    if (/[\p{L}\p{N}]/u.test(char)) {
      count += 1;
    }
  }
  return count;
}

export function matchTemplate(
  text: string,
  start: number,
  end: number,
  template: string,
  context: MatchContext,
): TemplateMatch | null {
  const tokens = tokenizeTemplate(template);
  let pos = skipSpaceAndDecoration(text, start, end);
  const slots: SlotCapture[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const nextLiteral =
      tokens.slice(i + 1).find((item) => item.kind === 'literal')?.value ??
      null;
    if (token.kind === 'literal') {
      if (!text.startsWith(token.value, pos)) {
        return null;
      }
      pos += token.value.length;
      continue;
    }
    const captured = matchPlaceholder(
      text,
      pos,
      end,
      token.value as TemplatePlaceholder,
      nextLiteral,
      context,
    );
    if (!captured) {
      return null;
    }
    slots.push(captured);
    pos = captured.end;
  }
  pos = skipSpaceAndDecoration(text, pos, end);
  if (remainingAlnumLength(text, pos, end) > 0) {
    return null;
  }
  return { start, end, slots };
}

type SlotMatcher = (
  text: string,
  pos: number,
  windowEnd: number,
  placeholder: TemplatePlaceholder,
  context: MatchContext,
) => SlotCapture | null;

function prefixCapture(
  placeholder: TemplatePlaceholder,
  pos: number,
  phrase: string | null,
): SlotCapture | null {
  if (!phrase) {
    return null;
  }
  return { placeholder, start: pos, end: pos + phrase.length, text: phrase };
}

const matchLocationPlaceholder: SlotMatcher = (
  _text,
  pos,
  windowEnd,
  placeholder,
  context,
) => matchLocationSlot(pos, windowEnd, placeholder, context.mentions);

const SLOT_MATCHERS: Partial<Record<TemplatePlaceholder, SlotMatcher>> = {
  THREAT_PHRASE: (text, pos, windowEnd, placeholder, context) =>
    matchPhraseMapping(
      text,
      pos,
      windowEnd,
      context.threatPhrases,
      placeholder,
    ),
  ACTION_PHRASE: (text, pos, windowEnd, placeholder, context) =>
    matchPhraseMapping(
      text,
      pos,
      windowEnd,
      context.actionPhrases,
      placeholder,
    ),
  SHELTER_PHRASE: (text, pos, windowEnd, placeholder, context) =>
    prefixCapture(
      placeholder,
      pos,
      longestPrefix(text, pos, windowEnd, context.shelterPhrases),
    ),
  DIRECTION: (text, pos, windowEnd, placeholder, context) => {
    const hit = longestDirectionPhrase(
      text,
      pos,
      windowEnd,
      context.directionPhrases,
    );
    if (!hit) {
      return null;
    }
    return {
      placeholder,
      start: pos,
      end: pos + hit.phrase.length,
      text: hit.phrase,
      direction: hit.direction,
    };
  },
  TARGET: matchLocationPlaceholder,
  STATE_CONTEXT: matchLocationPlaceholder,
  SPATIAL_REFERENCE: matchLocationPlaceholder,
};

function matchPlaceholder(
  text: string,
  pos: number,
  end: number,
  placeholder: TemplatePlaceholder,
  nextLiteral: string | null,
  context: MatchContext,
): SlotCapture | null {
  const bound = nextLiteral ? text.indexOf(nextLiteral, pos) : end;
  if (bound < 0 || bound < pos) {
    return null;
  }
  const matcher = SLOT_MATCHERS[placeholder];
  return matcher
    ? matcher(text, pos, Math.min(bound, end), placeholder, context)
    : null;
}

function longestDirectionPhrase(
  text: string,
  pos: number,
  windowEnd: number,
  phrases: DirectionPhraseMapping[],
): { phrase: string; direction: MovementDirection } | null {
  const flattened = phrases
    .flatMap((mapping) =>
      mapping.phrases.map((phrase) => ({
        phrase: phrase.toLocaleLowerCase('en'),
        direction: mapping.direction,
      })),
    )
    .sort((left, right) => right.phrase.length - left.phrase.length);
  for (const item of flattened) {
    if (
      text.startsWith(item.phrase, pos) &&
      pos + item.phrase.length <= windowEnd
    ) {
      return item;
    }
  }
  return null;
}

function matchPhraseMapping(
  text: string,
  pos: number,
  windowEnd: number,
  phrases: PhraseMapping[],
  placeholder: TemplatePlaceholder,
): SlotCapture | null {
  const flattened = phrases
    .flatMap((mapping) =>
      mapping.phrases.map((phrase) => ({
        phrase: phrase.toLocaleLowerCase('en'),
        mapping,
      })),
    )
    .sort((left, right) => right.phrase.length - left.phrase.length);
  for (const item of flattened) {
    if (
      text.startsWith(item.phrase, pos) &&
      pos + item.phrase.length <= windowEnd
    ) {
      return {
        placeholder,
        start: pos,
        end: pos + item.phrase.length,
        text: item.phrase,
        phrase: item.mapping,
      };
    }
  }
  return null;
}

function longestPrefix(
  text: string,
  pos: number,
  windowEnd: number,
  phrases: string[],
): string | null {
  const sorted = [...phrases]
    .map((item) => item.toLocaleLowerCase('en'))
    .sort((left, right) => right.length - left.length);
  for (const phrase of sorted) {
    if (text.startsWith(phrase, pos) && pos + phrase.length <= windowEnd) {
      return phrase;
    }
  }
  return null;
}

/**
 * How far past the expected position a location mention may start when none
 * starts exactly there (one decoration grapheme, such as a bullet).
 */
const SLOT_START_TOLERANCE = 1;

function matchLocationSlot(
  pos: number,
  windowEnd: number,
  placeholder: TemplatePlaceholder,
  mentions: LocationMentionOccurrence[],
): SlotCapture | null {
  const candidates = mentions.filter(
    (mention) =>
      mention.start >= pos &&
      mention.end <= windowEnd &&
      mention.start < windowEnd,
  );
  const atPos = candidates.filter((mention) => mention.start === pos);
  const pool =
    atPos.length > 0
      ? atPos
      : candidates.filter(
          (mention) => mention.start <= pos + SLOT_START_TOLERANCE,
        );
  if (pool.length === 0) {
    return null;
  }
  const ranked = [...pool].sort((left, right) => {
    const localLeft = isLocal(left) ? 1 : 0;
    const localRight = isLocal(right) ? 1 : 0;
    if (localLeft !== localRight) {
      return localRight - localLeft;
    }
    return right.end - left.end;
  });
  let chosen = ranked[0];
  if (placeholder === 'STATE_CONTEXT') {
    chosen =
      ranked.find(
        (item) => item.resolvedHit?.region.type === RegionType.STATE,
      ) ?? chosen;
    if (chosen.resolvedHit?.region.type !== RegionType.STATE) {
      return null;
    }
  }
  return {
    placeholder,
    start: chosen.start,
    end: chosen.end,
    text: chosen.text,
    mention: chosen,
  };
}

function isLocal(mention: LocationMentionOccurrence): boolean {
  const type = mention.resolvedHit?.region.type;
  return type === RegionType.SETTLEMENT || type === RegionType.COMMUNITY;
}

export function phraseKind(
  mapping: PhraseMapping | undefined,
  fallbackAction: ThreatAction | undefined,
): {
  kind: SignalKind;
  threatType: ThreatType | null;
  action: ThreatAction;
  mentionedModels: string[];
} | null {
  if (!mapping) {
    return null;
  }
  if (mapping.threatType === ThreatType.UNKNOWN) {
    return null;
  }
  return {
    kind: mapping.kind,
    threatType: mapping.threatType,
    action: mapping.action ?? fallbackAction ?? ThreatAction.START,
    mentionedModels: mapping.mentionedModels ?? [],
  };
}
