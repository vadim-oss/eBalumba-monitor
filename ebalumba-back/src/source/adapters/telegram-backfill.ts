import {
  TelegramFetchMessagesOptions,
  TelegramMessageLike,
} from './telegram.types';
import { telegramDate } from './telegram-message.mapper';

const TELEGRAM_BACKFILL_PAGE_SIZE = 100;
const TELEGRAM_BACKFILL_MAX_PAGES = 100;

export interface TelegramBackfillPageClient {
  fetchMessages(
    channel: string,
    options: TelegramFetchMessagesOptions,
  ): Promise<TelegramMessageLike[]>;
}

/**
 * Pages Telegram history so a long outage cannot drop older messages that
 * sit behind the newest page: up to `TELEGRAM_BACKFILL_MAX_PAGES` pages of
 * `TELEGRAM_BACKFILL_PAGE_SIZE` messages. Only messages dated at or after
 * `since` are returned, so the backfill never reaches further back than the
 * age window.
 *
 * With a cursor, pages oldest-to-newest after that id and drops the messages
 * older than `since` on the way.
 * Without a cursor, pages newest-to-oldest until `since`.
 */
export async function collectTelegramBackfill(
  client: TelegramBackfillPageClient,
  channel: string,
  options: {
    afterMessageId: number | null;
    since: Date;
    pageSize?: number;
    maxPages?: number;
  },
): Promise<{ messages: TelegramMessageLike[]; truncated: boolean }> {
  const pageSize = options.pageSize ?? TELEGRAM_BACKFILL_PAGE_SIZE;
  const maxPages = options.maxPages ?? TELEGRAM_BACKFILL_MAX_PAGES;

  if (options.afterMessageId) {
    return collectAfterCursor(client, channel, {
      afterMessageId: options.afterMessageId,
      since: options.since,
      pageSize,
      maxPages,
    });
  }

  return collectRecentWindow(client, channel, {
    since: options.since,
    pageSize,
    maxPages,
  });
}

async function collectAfterCursor(
  client: TelegramBackfillPageClient,
  channel: string,
  options: {
    afterMessageId: number;
    since: Date;
    pageSize: number;
    maxPages: number;
  },
): Promise<{ messages: TelegramMessageLike[]; truncated: boolean }> {
  const messages: TelegramMessageLike[] = [];
  let afterMessageId = options.afterMessageId;

  for (let page = 0; page < options.maxPages; page += 1) {
    const batch = await client.fetchMessages(channel, {
      afterMessageId,
      since: options.since,
      limit: options.pageSize,
    });
    if (batch.length === 0) {
      return { messages, truncated: false };
    }

    messages.push(...batch.filter((item) => !isOlderThan(item, options.since)));
    afterMessageId = messageId(batch[batch.length - 1]) ?? afterMessageId;
    if (batch.length < options.pageSize) {
      return { messages, truncated: false };
    }
  }

  return { messages, truncated: true };
}

async function collectRecentWindow(
  client: TelegramBackfillPageClient,
  channel: string,
  options: { since: Date; pageSize: number; maxPages: number },
): Promise<{ messages: TelegramMessageLike[]; truncated: boolean }> {
  const newestFirst: TelegramMessageLike[] = [];
  let offsetId = 0;

  for (let page = 0; page < options.maxPages; page += 1) {
    const batch = await client.fetchMessages(channel, {
      afterMessageId: null,
      offsetId,
      since: options.since,
      limit: options.pageSize,
    });
    if (batch.length === 0) {
      break;
    }

    newestFirst.push(...batch);
    const oldest = batch[batch.length - 1];
    const oldestId = messageId(oldest);
    if (batch.length < options.pageSize || isOlderThan(oldest, options.since)) {
      return {
        messages: sortById(newestFirst),
        truncated: false,
      };
    }
    if (!oldestId) {
      break;
    }
    offsetId = oldestId;
  }

  return {
    messages: sortById(newestFirst),
    truncated: newestFirst.length >= options.pageSize * options.maxPages,
  };
}

function sortById(messages: TelegramMessageLike[]): TelegramMessageLike[] {
  return [...messages].sort(
    (left, right) => (messageId(left) ?? 0) - (messageId(right) ?? 0),
  );
}

export function messageId(message: TelegramMessageLike): number | null {
  if (typeof message.id === 'number' && Number.isSafeInteger(message.id)) {
    return message.id;
  }
  if (typeof message.id === 'string') {
    const parsed = Number.parseInt(message.id, 10);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

export type BackfillDeliveryStatus = 'ok' | 'failed' | 'skipped';

export interface BackfillDeliveryResult {
  externalMessageId: string | null;
  status: BackfillDeliveryStatus;
}

function chunkItems<T>(items: T[], size: number): T[][] {
  const chunkSize = Math.max(1, size);
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += chunkSize) {
    chunks.push(items.slice(index, index + chunkSize));
  }
  return chunks;
}

/**
 * Walk a chunk in Telegram id order. Skipped (unusable) messages are gaps.
 * The first failed delivery stops the cursor so it cannot jump over a hole.
 */
export function sequentialCursorAfterChunk(
  results: BackfillDeliveryResult[],
): string | null {
  let last: string | null = null;
  for (const result of results) {
    if (result.status === 'skipped') {
      continue;
    }
    if (result.status === 'failed' || !result.externalMessageId) {
      break;
    }
    last = result.externalMessageId;
  }
  return last;
}

/**
 * Delivers the messages in id order, chunk by chunk, and commits the cursor
 * after each chunk. `complete` is false when a failed delivery stopped the
 * backfill before the last message.
 */
export async function deliverTelegramBackfillMessages(input: {
  messages: TelegramMessageLike[];
  chunkSize: number;
  deliver: (message: TelegramMessageLike) => Promise<BackfillDeliveryResult>;
  rememberCursor: (externalMessageId: string) => Promise<void>;
}): Promise<{ delivered: number; complete: boolean }> {
  let delivered = 0;
  const ordered = [...input.messages].sort(
    (left, right) => (messageId(left) ?? 0) - (messageId(right) ?? 0),
  );
  for (const chunk of chunkItems(ordered, input.chunkSize)) {
    const results = await Promise.all(
      chunk.map((message) => input.deliver(message)),
    );
    delivered += results.filter((result) => result.status === 'ok').length;
    const cursor = sequentialCursorAfterChunk(results);
    if (cursor) {
      await input.rememberCursor(cursor);
    }
    if (results.some((result) => result.status === 'failed')) {
      return { delivered, complete: false };
    }
  }
  return { delivered, complete: true };
}

/** A message without a readable date is kept: the window cannot be checked. */
function isOlderThan(message: TelegramMessageLike, since: Date): boolean {
  const date = telegramDate(message.date);
  return date !== null && date < since;
}
