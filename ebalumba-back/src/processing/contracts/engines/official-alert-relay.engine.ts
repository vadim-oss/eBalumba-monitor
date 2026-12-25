import type { z } from 'zod';
import { MessageClass } from '../../../common/enums';
import type { LocationMentionOccurrence } from '../../claims/location-mentions';
import { OfficialAlertRelayConfigSchema } from '../parser-config.schema';
import type {
  StructureParseLocation,
  StructureParseResult,
  StructureParseSection,
  StructureParser,
  StructureParserInput,
} from '../structure-parse.types';
import {
  sectionOf,
  splitNonEmptyLines,
  unmatchedResult,
} from '../engine-helpers';
import { parseEngineConfig } from './engine-common';

interface Span {
  text: string;
  start: number;
  end: number;
}

/** Leading emoji, bullets and punctuation before the first letter. */
const LEADING_MARKS = /^[^\p{L}\p{N}]+/u;
/** A state qualifier after a place: `Riverton (Northfield state)`. */
const STATE_BRACKET = /\s*\([^()\n]+ state\)$/iu;

type OfficialAlertRelayConfig = z.output<typeof OfficialAlertRelayConfigSchema>;

interface RelayLayout {
  sections: StructureParseSection[];
  places: Span[];
}

/** Sections and place spans of one block; null when the block has neither relay shape. */
function blockLayout(
  lines: Span[],
  statuses: readonly string[],
  config: OfficialAlertRelayConfig,
): RelayLayout | null {
  const first = withoutLeadingMarks(lines[0]);
  const listItems = lines.slice(1);
  if (
    listItems.length > 0 &&
    isStatusLine(first.text, statuses) &&
    listItems.every((line) => startsWithBullet(line, config.bulletMarkers))
  ) {
    return {
      sections: [
        sectionOf('status', lines[0]),
        ...listItems.map((item) => sectionOf('item', item)),
      ],
      places: listItems.map((item) => placeOf(withoutLeadingMarks(item))),
    };
  }
  if (
    lines.length === 2 &&
    isStatusSentence(
      withoutLeadingMarks(lines[1]).text,
      statuses,
      config.tailPhrases,
    )
  ) {
    return {
      sections: [sectionOf('place', lines[0]), sectionOf('status', lines[1])],
      places: [placeOf(first)],
    };
  }
  return null;
}

function relayLayout(
  blocks: Span[][],
  config: OfficialAlertRelayConfig,
): RelayLayout | null {
  const statuses = [...config.statusPhrases].sort(
    (left, right) => right.length - left.length,
  );
  const layout: RelayLayout = { sections: [], places: [] };
  for (const lines of blocks) {
    const block = blockLayout(lines, statuses, config);
    if (!block) {
      return null;
    }
    layout.sections.push(...block.sections);
    layout.places.push(...block.places);
  }
  return layout;
}

function resolvePlaces(
  mentions: readonly LocationMentionOccurrence[],
  places: Span[],
): { locations: StructureParseLocation[]; unresolved: string[] } {
  const locations: StructureParseLocation[] = [];
  const unresolved: string[] = [];
  for (const place of places) {
    const mention = mentionAt(mentions, place);
    if (!mention) {
      unresolved.push(place.text);
      continue;
    }
    locations.push({
      start: mention.start,
      end: mention.end,
      text: mention.text,
      role: 'CONTEXT',
      regionId: mention.resolvedHit?.region.id ?? null,
      ambiguous: !mention.resolvedHit,
    });
  }
  return { locations, unresolved };
}

/**
 * Official alert state relayed by an official channel: a place line
 * (`🟡 Riverton (Northfield state)`) followed by a status sentence (`Yellow
 * level alert. Stay indoors!`), a status line followed by a bulleted place
 * list (`• Riverton`; the markers come from the config), or several such
 * blocks separated by a blank line. The whole text must match and every
 * place must be a known location mention; the result carries no claims and
 * is SERVICE / NON_ACTIONABLE: the official alert layer already shows this
 * state.
 */
export const officialAlertRelayEngine: StructureParser = {
  key: 'official_alert_relay',
  version: '1',
  supportedOutputSchemaVersions: ['1'],
  parse(input: StructureParserInput): StructureParseResult {
    const setup = parseEngineConfig(
      this,
      input,
      OfficialAlertRelayConfigSchema,
    );
    if (!setup.ok) {
      return setup.result;
    }
    const config = setup.config;
    const blocks = blocksOf(input.text);
    if (blocks.length === 0) {
      return unmatchedResult('relay_empty');
    }
    const layout = relayLayout(blocks, config);
    if (!layout) {
      return unmatchedResult('relay_block_shape');
    }
    const { locations, unresolved } = resolvePlaces(
      input.locationMentions,
      layout.places,
    );
    const finalizable = layout.places.length > 0 && unresolved.length === 0;
    return {
      matched: true,
      deterministicFinalizable: finalizable,
      reason: finalizable ? config.reason : 'relay_place_unresolved',
      sections: layout.sections,
      threatMentions: [],
      locations,
      movementDirection: null,
      contextOnlyHeaderLocation: false,
      unconsumedText: '',
      unconsumedTextLength: 0,
      diagnostics: [
        'matched_official_alert_relay',
        ...unresolved.map((text) => `relay_place_unresolved:${text}`),
      ],
      claims: [],
      directions: [],
      nonActionable: {
        messageClass: MessageClass.SERVICE,
        reason: config.reason,
      },
    };
  },
};

/** Non-empty lines grouped into blocks; a blank line starts a new block. */
function blocksOf(text: string): Span[][] {
  const blocks: Span[][] = [];
  let current: Span[] = [];
  let previousEnd = -1;
  for (const line of splitNonEmptyLines(text)) {
    if (
      current.length > 0 &&
      /\n\s*\n/.test(text.slice(previousEnd, line.start))
    ) {
      blocks.push(current);
      current = [];
    }
    current.push(line);
    previousEnd = line.end;
  }
  if (current.length > 0) {
    blocks.push(current);
  }
  return blocks;
}

function withoutLeadingMarks(line: Span): Span {
  const marks = line.text.match(LEADING_MARKS)?.[0].length ?? 0;
  return {
    text: line.text.slice(marks),
    start: line.start + marks,
    end: line.end,
  };
}

function startsWithBullet(line: Span, bullets: readonly string[]): boolean {
  return bullets.some((bullet) => line.text.startsWith(bullet));
}

function trimPunctuation(value: string): string {
  return value.replace(/[\s.!:]+$/u, '');
}

function isStatusLine(text: string, statuses: readonly string[]): boolean {
  return statuses.includes(trimPunctuation(text));
}

/** `yellow alert level. stay indoors!`: the status, then an optional tail. */
function isStatusSentence(
  text: string,
  statuses: readonly string[],
  tails: readonly string[],
): boolean {
  const status = statuses.find((phrase) => text.startsWith(phrase));
  if (!status) {
    return false;
  }
  const rest = trimPunctuation(
    text.slice(status.length).replace(/^[\s.!,:]+/u, ''),
  );
  return rest === '' || tails.includes(rest);
}

/** The place part of a line: without a trailing `(<name> state)`. */
function placeOf(line: Span): Span {
  const bracket = line.text.match(STATE_BRACKET);
  const text = bracket ? line.text.slice(0, bracket.index) : line.text;
  const trimmed = text.trimEnd();
  return { text: trimmed, start: line.start, end: line.start + trimmed.length };
}

/** A known location mention covering exactly the place (ambiguous is fine). */
function mentionAt(
  mentions: readonly LocationMentionOccurrence[],
  place: Span,
): LocationMentionOccurrence | null {
  return (
    mentions.find(
      (mention) =>
        mention.start === place.start &&
        mention.end === place.end &&
        (mention.resolvedHit != null || mention.candidates.length > 0),
    ) ?? null
  );
}
