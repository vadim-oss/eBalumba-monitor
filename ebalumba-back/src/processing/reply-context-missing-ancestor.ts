import type { Repository } from 'typeorm';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { FIND_MISSING_ANCESTOR_RUNS_SQL } from './reply-context-lifecycle.sql';
import { loadRawMessagesInOrder } from './raw-messages-in-order';

export interface MissingAncestorChild {
  child: RawMessage;
  replyContextSnapshot: unknown;
}

interface SnapshotChainItem {
  rawMessageId: string;
  externalMessageId: string;
  depth: number;
}

/**
 * Current runs whose reply context was built with a missing ancestor, of
 * messages published at or after `publishedSince`, oldest first.
 */
export async function findMissingAncestorChildren(
  rawMessages: Repository<RawMessage>,
  excluded: Set<string>,
  limit: number,
  publishedSince: Date,
): Promise<MissingAncestorChild[]> {
  const rows = await rawMessages.query<
    Array<{ id: string; replyContextSnapshot?: unknown }>
  >(FIND_MISSING_ANCESTOR_RUNS_SQL, [[...excluded], limit, publishedSince]);
  const snapshots = new Map(
    rows.map((row) => [row.id, row.replyContextSnapshot]),
  );
  const children = await loadRawMessagesInOrder(
    rawMessages,
    rows.map((row) => row.id),
  );
  return children.map((child) => ({
    child,
    replyContextSnapshot: snapshots.get(child.id),
  }));
}

/** The stored ancestor that was missing when the child's run was built, if it has arrived since. */
export async function findArrivedMissingAncestor(
  rawMessages: Repository<RawMessage>,
  child: RawMessage,
  snapshot: unknown,
  maxDepth: number,
): Promise<RawMessage | null> {
  const missing = await missingAncestorHop(
    rawMessages,
    child,
    snapshot,
    maxDepth,
  );
  if (!missing) {
    return null;
  }
  const ancestor = await rawMessages.findOne({
    where: {
      sourceId: child.sourceId,
      externalMessageId: missing.externalMessageId,
    },
  });
  if (!ancestor || ancestor.id === child.id) {
    return null;
  }
  return ancestor;
}

async function missingAncestorHop(
  rawMessages: Repository<RawMessage>,
  child: RawMessage,
  snapshot: unknown,
  maxDepth: number,
): Promise<{ externalMessageId: string } | null> {
  const items = snapshotChainItems(snapshot);
  if (items.length === 0) {
    if (!child.replyToExternalMessageId || maxDepth < 1) {
      return null;
    }
    return { externalMessageId: child.replyToExternalMessageId };
  }
  const deepest = items.reduce((current, item) =>
    item.depth >= current.depth ? item : current,
  );
  if (deepest.depth >= maxDepth) {
    return null;
  }
  const deepestMessage =
    (await rawMessages.findOne({
      where: { id: deepest.rawMessageId },
    })) ??
    (await rawMessages.findOne({
      where: {
        sourceId: child.sourceId,
        externalMessageId: deepest.externalMessageId,
      },
    }));
  const missingExternalId = deepestMessage?.replyToExternalMessageId;
  if (!missingExternalId) {
    return null;
  }
  return { externalMessageId: missingExternalId };
}

function snapshotChainItem(item: unknown): SnapshotChainItem | null {
  if (!item || typeof item !== 'object') {
    return null;
  }
  const record = item as {
    rawMessageId?: unknown;
    externalMessageId?: unknown;
    depth?: unknown;
  };
  if (
    typeof record.rawMessageId !== 'string' ||
    typeof record.externalMessageId !== 'string' ||
    typeof record.depth !== 'number'
  ) {
    return null;
  }
  return {
    rawMessageId: record.rawMessageId,
    externalMessageId: record.externalMessageId,
    depth: record.depth,
  };
}

function snapshotChainItems(snapshot: unknown): SnapshotChainItem[] {
  if (!snapshot || typeof snapshot !== 'object') {
    return [];
  }
  const items = (snapshot as { items?: unknown }).items;
  if (!Array.isArray(items)) {
    return [];
  }
  const parsed: SnapshotChainItem[] = [];
  for (const item of items) {
    const chainItem = snapshotChainItem(item);
    if (chainItem) {
      parsed.push(chainItem);
    }
  }
  return parsed;
}
