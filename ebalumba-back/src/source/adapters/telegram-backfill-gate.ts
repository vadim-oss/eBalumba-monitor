import { messageId } from './telegram-backfill';
import { telegramDate } from './telegram-message.mapper';
import { TelegramMessageLike, TelegramWatchEvent } from './telegram.types';

/** Identifies one version of a message: its id and its edit time. */
export function messageVersionKey(message: TelegramMessageLike): string | null {
  const id = messageId(message);
  if (id === null) {
    return null;
  }
  return `${id}:${telegramDate(message.editDate)?.getTime() ?? ''}`;
}

/**
 * Orders the live updates of a channel behind its startup backfill.
 *
 * While a channel's backfill runs, its live events are held back; after it,
 * they are delivered in arrival order, without the message versions the
 * backfill already delivered, so the cursor never moves past a message the
 * backfill has not delivered yet. A channel whose backfill stopped before the
 * live edge (a failed delivery or a truncated history) keeps its cursor where
 * the backfill put it for the rest of the run, so the next start backfills
 * the hole again.
 */
export class TelegramBackfillGate {
  private readonly buffers = new Map<string, TelegramWatchEvent[]>();
  private readonly cursorHeld = new Set<string>();

  /** Starts holding back the live events of a source. */
  hold(sourceId: string): void {
    if (!this.buffers.has(sourceId)) {
      this.buffers.set(sourceId, []);
    }
  }

  /** Keeps the event when the source is held back; false to deliver it now. */
  offer(sourceId: string, event: TelegramWatchEvent): boolean {
    const buffer = this.buffers.get(sourceId);
    if (!buffer) {
      return false;
    }
    buffer.push(event);
    return true;
  }

  /**
   * Delivers the held events in arrival order, skipping the message versions
   * in `delivered` and repeats among the held events; events that arrive
   * during the release join the same queue. Afterwards events pass through.
   */
  async release(
    sourceId: string,
    delivered: ReadonlySet<string>,
    deliver: (event: TelegramWatchEvent) => Promise<void>,
  ): Promise<void> {
    const buffer = this.buffers.get(sourceId);
    if (!buffer) {
      return;
    }
    const seen = new Set(delivered);
    let event = buffer.shift();
    while (event) {
      const key =
        event.kind === 'message' ? messageVersionKey(event.message) : null;
      if (key === null || !seen.has(key)) {
        if (key !== null) {
          seen.add(key);
        }
        await deliver(event);
      }
      event = buffer.shift();
    }
    this.buffers.delete(sourceId);
  }

  /** Drops the held events of a source whose channel cannot be read. */
  discard(sourceId: string): void {
    this.buffers.delete(sourceId);
  }

  /** The backfill of the source stopped before the live edge. */
  holdCursor(sourceId: string): void {
    this.cursorHeld.add(sourceId);
  }

  isCursorHeld(sourceId: string): boolean {
    return this.cursorHeld.has(sourceId);
  }

  clear(): void {
    this.buffers.clear();
    this.cursorHeld.clear();
  }
}
