import { createHash } from 'crypto';
import {
  mentionRegionGeo,
  type MentionRegionGeo,
} from './claims/mention-region-geo';
import type { LocationMentionOccurrence } from './claims/location-mentions';
import type {
  RawMessageReplyContext,
  ReplyChainStopReason,
  ReplyParentStatus,
} from './state/processing-state';

export const REPLY_DESCENDANT_BATCH_SIZE = 100;

export type { ReplyChainStopReason } from './state/processing-state';

export interface ReplyChainLimits {
  maxDepth: number;
  maxChars: number;
}

export interface ReplyChainSqlRow {
  id: string | null;
  externalMessageId: string;
  replyToExternalMessageId: string | null;
  text: string | null;
  publishedAt: Date | string | null;
  processingStatus: string | null;
  textHash: string | null;
  depth: number;
  seedStop: ReplyChainStopReason | null;
  nextStop: ReplyChainStopReason | 'CONTINUE' | null;
  visited: string[] | null;
}

export interface ReplyChainLookup {
  status: ReplyParentStatus;
  chain: RawMessageReplyContext[];
  loadedDepth: number;
  loadedMessages: number;
  totalChars: number;
  stopReason: ReplyChainStopReason;
  truncated: boolean;
  missingAncestor: boolean;
}

export const EMPTY_REPLY_CHAIN_LOOKUP: ReplyChainLookup = {
  status: 'none',
  chain: [],
  loadedDepth: 0,
  loadedMessages: 0,
  totalChars: 0,
  stopReason: 'ROOT',
  truncated: false,
  missingAncestor: false,
};

/** Lookup for a chain that stopped at its seed (no rows, or a missing/skipped direct parent). */
function seedStopLookup(rows: ReplyChainSqlRow[]): ReplyChainLookup | null {
  if (rows.length === 0) {
    return {
      ...EMPTY_REPLY_CHAIN_LOOKUP,
      status: 'missing',
      stopReason: 'MISSING',
      missingAncestor: true,
    };
  }
  const seedStop = rows[0]?.seedStop;
  if (seedStop !== 'MISSING' && seedStop !== 'SKIPPED') {
    return null;
  }
  return {
    status: seedStop === 'SKIPPED' ? 'skipped' : 'missing',
    chain: [],
    loadedDepth: 0,
    loadedMessages: 0,
    totalChars: 0,
    stopReason: seedStop,
    truncated: false,
    missingAncestor: seedStop === 'MISSING',
  };
}

interface CollectedChain {
  chain: RawMessageReplyContext[];
  totalChars: number;
  truncated: boolean;
  stopReason: ReplyChainStopReason | null;
}

/** Walks rows by depth until a depth or character limit stops the chain. */
function collectChain(
  included: ReplyChainSqlRow[],
  limits: ReplyChainLimits,
): CollectedChain {
  const chain: RawMessageReplyContext[] = [];
  let totalChars = 0;
  for (const row of included) {
    if (row.depth > limits.maxDepth) {
      return { chain, totalChars, truncated: false, stopReason: 'MAX_DEPTH' };
    }
    const rawText = row.text ?? '';
    if (chain.length === 0 && rawText.length > limits.maxChars) {
      const text = rawText.slice(0, limits.maxChars);
      chain.push(toContext({ ...row, text }));
      return {
        chain,
        totalChars: text.length,
        truncated: true,
        stopReason: 'MAX_CHARS',
      };
    }
    if (chain.length > 0 && totalChars + rawText.length > limits.maxChars) {
      return { chain, totalChars, truncated: true, stopReason: 'MAX_CHARS' };
    }
    chain.push(toContext({ ...row, text: rawText }));
    totalChars += rawText.length;
  }
  return { chain, totalChars, truncated: false, stopReason: null };
}

export function assembleReplyChain(
  rows: ReplyChainSqlRow[],
  limits: ReplyChainLimits,
): ReplyChainLookup {
  const seedLookup = seedStopLookup(rows);
  if (seedLookup) {
    return seedLookup;
  }
  const included = rows
    .filter((row) => row.id && row.seedStop == null)
    .sort((left, right) => left.depth - right.depth);
  const { chain, totalChars, truncated, ...collected } = collectChain(
    included,
    limits,
  );
  const last = chain.at(-1);
  const lastRow = included.find((row) => row.id === last?.rawMessageId);
  const stopReason =
    collected.stopReason ?? resolveStopReason(lastRow, limits.maxDepth);
  return {
    status: chain.length > 0 ? 'resolved' : 'missing',
    chain,
    loadedDepth: last?.depth ?? 0,
    loadedMessages: chain.length,
    totalChars,
    stopReason,
    truncated,
    missingAncestor: stopReason === 'MISSING',
  };
}

export function hashReplyContextText(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function toLlmReplyContextItem(context: RawMessageReplyContext): {
  rawMessageId: string;
  externalMessageId: string;
  text: string;
  publishedAt: string;
  depth: number;
  relation: 'REPLY';
  locationMentions: Array<{
    text: string;
    candidates: Array<{
      regionId: string;
      regionName: string;
      regionType: string;
    }>;
  }>;
} {
  return {
    rawMessageId: context.rawMessageId,
    externalMessageId: context.externalMessageId,
    text: context.text,
    publishedAt: context.publishedAt.toISOString(),
    depth: context.depth,
    relation: 'REPLY',
    locationMentions: (context.locationMentions ?? []).map((mention) => ({
      text: mention.text,
      candidates: mention.candidates.map((hit) => ({
        regionId: hit.region.id,
        regionName: hit.region.name,
        regionType: hit.region.type,
      })),
    })),
  };
}

export function toLlmReplyContextChain(
  chain: RawMessageReplyContext[],
): Array<ReturnType<typeof toLlmReplyContextItem>> {
  return [...chain]
    .sort((left, right) => right.depth - left.depth)
    .map(toLlmReplyContextItem);
}

export function replyContextChainSnapshot(
  chain: RawMessageReplyContext[],
  input: {
    truncated: boolean;
    stopReason: ReplyChainStopReason | null;
    missingAncestor: boolean;
  },
): {
  truncated: boolean;
  stopReason: ReplyChainStopReason | null;
  missingAncestor: boolean;
  items: Array<{
    rawMessageId: string;
    externalMessageId: string;
    depth: number;
    text: string;
    textHash: string;
    locationCandidates: Array<{
      text: string;
      regionIds: string[];
      regionGeo: Record<string, MentionRegionGeo>;
    }>;
  }>;
} {
  return {
    truncated: input.truncated,
    stopReason: input.stopReason,
    missingAncestor: input.missingAncestor,
    items: chain.map((item) => ({
      rawMessageId: item.rawMessageId,
      externalMessageId: item.externalMessageId,
      depth: item.depth,
      text: item.text,
      textHash: hashReplyContextText(item.text),
      locationCandidates: (item.locationMentions ?? []).map((mention) => ({
        text: mention.text,
        regionIds: mention.candidates.map((hit) => hit.region.id),
        regionGeo: mentionRegionGeo([
          mention.resolvedHit,
          ...mention.candidates,
        ]),
      })),
    })),
  };
}

export function directReplyRawMessageId(
  chain: RawMessageReplyContext[],
): string | null {
  return chain.find((item) => item.depth === 1)?.rawMessageId ?? null;
}

function toContext(row: ReplyChainSqlRow): RawMessageReplyContext {
  const publishedAt =
    row.publishedAt instanceof Date
      ? row.publishedAt
      : new Date(row.publishedAt ?? 0);
  return {
    rawMessageId: row.id as string,
    externalMessageId: row.externalMessageId,
    text: row.text ?? '',
    publishedAt,
    depth: row.depth,
    relation: 'REPLY',
    locationMentions: [] as LocationMentionOccurrence[],
  };
}

function resolveStopReason(
  lastRow: ReplyChainSqlRow | undefined,
  maxDepth: number,
): ReplyChainStopReason {
  if (!lastRow) {
    return 'MISSING';
  }
  if (lastRow.nextStop && lastRow.nextStop !== 'CONTINUE') {
    return lastRow.nextStop;
  }
  if (lastRow.replyToExternalMessageId == null) {
    return 'ROOT';
  }
  if (lastRow.depth >= maxDepth) {
    return 'MAX_DEPTH';
  }
  return 'ROOT';
}
