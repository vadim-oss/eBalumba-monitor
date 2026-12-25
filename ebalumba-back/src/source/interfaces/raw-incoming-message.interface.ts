import type { MessageOrigin } from '../../common/enums';

export interface RawIncomingMessage {
  sourceId: string;
  externalMessageId: string;
  publishedAt: Date;
  editedAt?: Date;
  text: string;
  rawPayload?: unknown;
  /**
   * Parent Telegram/source message id when this message is a reply.
   * `undefined` — adapter did not supply reply information.
   * `null` — the message is definitely not a reply.
   * `string` — parent `externalMessageId`.
   */
  replyToExternalMessageId?: string | null;
  /** Telegram deleted the source message; ingest marks it skipped and retracts. */
  deleted?: boolean;
  /**
   * Live Telegram updates persist the source cursor after processing.
   * Backfill sets this to false and commits a sequential cursor per chunk.
   */
  persistCursor?: boolean;
  /**
   * A delivery of a stored id without `editedAt` is a new edit, stamped at
   * receive time (demo re-posts). Without this flag such a delivery is the
   * original version (Telegram sends the original post without an edit date),
   * which an already edited row ignores.
   */
  repostIsEdit?: boolean;
  /** Defaults to LIVE; demo ingestion and reprocessing send BULK. */
  origin?: MessageOrigin;
}
