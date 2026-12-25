import { createHash } from 'crypto';
import { graphemeSpans, firstGrapheme } from './grapheme';

const EMOJI_GRAPHEME = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
const MARKDOWN = /^[*_~`]+$/u;

export interface SymbolMention {
  start: number;
  end: number;
  grapheme: string;
  token: string;
}

export function isEmojiGrapheme(grapheme: string): boolean {
  return EMOJI_GRAPHEME.test(grapheme);
}

export function isDecorationGrapheme(grapheme: string): boolean {
  return isEmojiGrapheme(grapheme) || MARKDOWN.test(grapheme);
}

export function sourceEmojiToken(
  sourceNamespace: string,
  grapheme: string,
): string {
  const normalized = grapheme.normalize('NFC');
  const digest = createHash('sha256')
    .update(`${sourceNamespace}\0${normalized}`, 'utf8')
    .digest('hex');
  return `[SRC_EMOJI_${digest}]`;
}

export function extractSymbolMentions(
  text: string,
  sourceNamespace: string,
): SymbolMention[] {
  const mentions: SymbolMention[] = [];
  for (const span of graphemeSpans(text)) {
    if (!isEmojiGrapheme(span.grapheme)) {
      continue;
    }
    const grapheme = span.grapheme.normalize('NFC');
    mentions.push({
      start: span.start,
      end: span.end,
      grapheme,
      token: sourceEmojiToken(sourceNamespace, grapheme),
    });
  }
  return mentions;
}

function applySpanReplacements(
  text: string,
  replacements: Array<{ start: number; end: number; value: string }>,
): string {
  const ordered = [...replacements]
    .filter((item) => item.end > item.start)
    .sort((left, right) => left.start - right.start || right.end - left.end);
  let output = '';
  let cursor = 0;
  for (const item of ordered) {
    if (item.start < cursor) {
      continue;
    }
    output += text.slice(cursor, item.start);
    output += item.value;
    cursor = item.end;
  }
  output += text.slice(cursor);
  return output;
}

export function semanticTextFromSymbols(
  text: string,
  mentions: SymbolMention[],
): string {
  return applySpanReplacements(
    text,
    mentions.map((mention) => ({
      start: mention.start,
      end: mention.end,
      value: mention.token,
    })),
  );
}

export interface EmbeddedEmojiScope {
  emojiPresent: boolean;
  mentionsByText: SymbolMention[][];
}

/**
 * One pass over the texts that are actually embedded: the symbol mentions of
 * each text (replacements come from them) and whether any text carries an
 * emoji at all.
 */
export function embeddedEmojiScope(
  texts: readonly string[],
  sourceNamespace: string | null,
): EmbeddedEmojiScope {
  const mentionsByText: SymbolMention[][] = [];
  let emojiPresent = false;
  for (const text of texts) {
    if (!sourceNamespace) {
      mentionsByText.push([]);
      if (!emojiPresent && textHasEmoji(text)) {
        emojiPresent = true;
      }
      continue;
    }
    const mentions = extractSymbolMentions(text, sourceNamespace);
    if (mentions.length > 0) {
      emojiPresent = true;
    }
    mentionsByText.push(mentions);
  }
  return { emojiPresent, mentionsByText };
}

function textHasEmoji(text: string): boolean {
  return graphemeSpans(text).some((span) => isEmojiGrapheme(span.grapheme));
}

export function skipGraphemes(
  text: string,
  pos: number,
  end: number,
  accept: (grapheme: string) => boolean,
): number {
  let cursor = pos;
  while (cursor < end) {
    const grapheme = firstGrapheme(text, cursor);
    if (!grapheme) {
      break;
    }
    const next = cursor + grapheme.length;
    if (next > end || !accept(grapheme)) {
      break;
    }
    cursor = next;
  }
  return cursor;
}
