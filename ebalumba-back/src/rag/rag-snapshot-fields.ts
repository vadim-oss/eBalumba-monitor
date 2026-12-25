import { ResolvedClaimSchema } from '../ai/schemas/resolved-claim.schema';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import { locationSpansFromReplyItem } from './rag-location-spans';
import {
  asRecord,
  numberField,
  stringArray,
  stringField,
} from './snapshot-record';

export { asRecord, numberField, stringField } from './snapshot-record';

/**
 * Field readers over persisted run snapshots (current message, extraction,
 * reply context) for building a Local RAG query from a stored run.
 */

export function rawMessageIdOf(
  current: Record<string, unknown>,
): string | null {
  return (
    stringField(current, 'id') || stringField(current, 'rawMessageId') || null
  );
}

/** One reply of a stored reply chain, as canonicalization reads it. */
export interface SnapshotReply {
  text: string;
  mentions: ReturnType<typeof locationSpansFromReplyItem>;
  rawMessageId: string;
  depth: number;
}

/**
 * The replies of a stored reply chain: the `items` of a run's reply context
 * snapshot or a dataset row's `replyContextChain`. Text is `normalizedText`,
 * else `text`; the id is `rawMessageId`, else `id`; depth defaults to 1. An
 * item without text or id is skipped. Capture, the live query and the
 * offline evaluation all read replies through this one parser, so the
 * canonical context they compute from the same chain is the same.
 */
export function repliesFromChainItems(items: unknown): SnapshotReply[] {
  if (!Array.isArray(items)) {
    return [];
  }
  return items.flatMap((item: unknown) => {
    const record = asRecord(item);
    const text =
      stringField(record, 'normalizedText') || stringField(record, 'text');
    const rawMessageId =
      stringField(record, 'rawMessageId') || stringField(record, 'id');
    if (!text || !rawMessageId) {
      return [];
    }
    return [
      {
        text,
        mentions: locationSpansFromReplyItem(record, text),
        rawMessageId,
        depth: numberField(record, 'depth') ?? 1,
      },
    ];
  });
}

export function repliesFromSnapshot(
  replyContextSnapshot: unknown,
): SnapshotReply[] {
  return repliesFromChainItems(asRecord(replyContextSnapshot).items);
}

export function mentionedModelsFromSnapshot(
  extraction: Record<string, unknown>,
): string[] {
  const nested = asRecord(extraction.extraction);
  const direct = arrayOfStrings(nested.mentionedModels);
  const mentions = extraction.threatMentions;
  const fromMentions = Array.isArray(mentions)
    ? mentions.flatMap((item) => arrayOfStrings(asRecord(item).mentionedModels))
    : [];
  return unique([...direct, ...fromMentions]);
}

export function hintsFromSnapshot(
  extraction: Record<string, unknown>,
): ResolvedClaim[] {
  const hints = extraction.deterministicClaimHints;
  if (!Array.isArray(hints)) {
    return [];
  }
  return hints.flatMap((item) => {
    const parsed = ResolvedClaimSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

function arrayOfStrings(value: unknown): string[] {
  return stringArray(value).filter((item) => item.length > 0);
}

export function unique(values: string[]): string[] {
  return [...new Set(values)];
}
