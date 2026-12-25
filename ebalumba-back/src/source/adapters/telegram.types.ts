import { Source } from '../entities/source.entity';

export interface TelegramMessageLike {
  id: unknown;
  message?: unknown;
  text?: unknown;
  date?: unknown;
  editDate?: unknown;
  peerId?: unknown;
  senderId?: unknown;
  className?: unknown;
  /** Teleproto `Message.replyTo` header (MessageReplyHeader / story header). */
  replyTo?: unknown;
  /** Teleproto custom getter `Message.replyToMsgId`. */
  replyToMsgId?: unknown;
}

export interface TelegramFetchMessagesOptions {
  afterMessageId: number | null;
  /** Exclusive newest bound when paging newest-to-oldest without a cursor. */
  offsetId?: number;
  since: Date;
  limit: number;
}

export type TelegramWatchEvent =
  | { kind: 'message'; message: TelegramMessageLike }
  | { kind: 'deleted'; messageIds: string[] };

/** Transport state of the client; `broken` means teleproto stopped reconnecting. */
export type TelegramConnectionState = 'connected' | 'disconnected' | 'broken';

export interface TelegramClientPort {
  /** One connection attempt; the caller owns retries until it succeeds. */
  connect(): Promise<void>;
  connectionState(): TelegramConnectionState;
  isAuthorized(): Promise<boolean>;
  fetchMessages(
    channel: string,
    options: TelegramFetchMessagesOptions,
  ): Promise<TelegramMessageLike[]>;
  watchMessages(
    channel: string,
    handler: (event: TelegramWatchEvent) => Promise<void>,
  ): () => void;
  disconnect(): Promise<void>;
}

export interface TelegramClientFactoryPort {
  create(params: {
    apiId: number;
    apiHash: string;
    session: string;
  }): TelegramClientPort;
}

export type TelegramSource = Pick<
  Source,
  'id' | 'name' | 'externalId' | 'lastExternalMessageId'
>;
