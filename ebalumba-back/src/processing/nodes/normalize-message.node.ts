import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { normalizeApostrophes } from '../../geo/region-name';
import type { ProcessingState } from '../state/processing-state';
import { PipelineNodeBase } from './pipeline-node';

export interface NormalizedMessage {
  normalizedText: string;
  textHash: string;
  hashtags: string[];
}

const URL_PATTERN = /https?:\/\/\S+/gi;
const HASHTAG_PATTERN = /#[\p{L}\p{N}_]+/gu;
const LINE_BREAKS = /\r\n|[\n\r\u2028\u2029]/g;
const HORIZONTAL_WHITESPACE = /[^\S\n]+/g;

/**
 * Canonical processing haystack: lowercase NFKC text with apostrophes folded,
 * URLs stripped, and horizontal whitespace collapsed. Line breaks are unified
 * to LF and kept as strong separators so threat/location/claim offsets share
 * one coordinate system. A blank line (two LF characters) is preserved so
 * location-only headers cannot attach across an empty line. Do not run
 * region-name normalization on this string. The steps are language-agnostic;
 * the language-specific word lists live in the dictionaries.
 */
export function normalizeMessageText(text: string): NormalizedMessage {
  const hashtags = text.match(HASHTAG_PATTERN) ?? [];
  const withoutUrls = text.replace(URL_PATTERN, ' ');
  const unicodeNormalized = normalizeApostrophes(withoutUrls.normalize('NFKC'));
  const withNewlines = unicodeNormalized.replace(LINE_BREAKS, '\n');
  const collapsed = withNewlines
    .replace(HORIZONTAL_WHITESPACE, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const normalizedText = collapsed.toLocaleLowerCase('en');
  const textHash = createHash('sha256').update(normalizedText).digest('hex');

  return {
    normalizedText,
    textHash,
    hashtags: hashtags.map((tag) => tag.toLocaleLowerCase('en')),
  };
}

@Injectable()
export class NormalizeMessageNode extends PipelineNodeBase {
  readonly name = 'normalize';

  async execute(state: ProcessingState): Promise<ProcessingState> {
    const result = normalizeMessageText(state.message.raw.text);
    state.normalization.text = result.normalizedText;
    state.normalization.textHash = result.textHash;
    state.normalization.hashtags = result.hashtags;
    state.message.raw.normalizedText = result.normalizedText;
    state.message.raw.textHash = result.textHash;
    return state;
  }
}
