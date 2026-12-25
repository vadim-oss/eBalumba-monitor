import { Injectable, Logger } from '@nestjs/common';
import type { AppConfig } from '../../common/config/app-config.service';
import { TelegramClient } from 'teleproto';
import { UpdateConnectionState } from 'teleproto/network';
import { StringSession } from 'teleproto/sessions';
import { TELEGRAM_RETRY_DELAY_MS } from './telegram-reconnect';
import { telegramDate } from './telegram-message.mapper';
import { teleprotoLogger } from './telegram-client-logger';
import {
  TelegramClientFactoryPort,
  TelegramClientPort,
  TelegramConnectionState,
  TelegramFetchMessagesOptions,
  TelegramMessageLike,
  TelegramWatchEvent,
} from './telegram.types';

export interface TelegramClientParams {
  apiId: number;
  apiHash: string;
  session: string;
}

/** The client credentials from TELEGRAM_*; null when one is missing or invalid. */
export function telegramClientParams(
  appConfig: AppConfig,
): TelegramClientParams | null {
  const apiId = Number.parseInt(appConfig.telegram.apiId(), 10);
  const apiHash = appConfig.telegram.apiHash().trim();
  const session = appConfig.telegram.session().trim();
  if (!Number.isSafeInteger(apiId) || apiId <= 0 || !apiHash || !session) {
    return null;
  }
  return { apiId, apiHash, session };
}

@Injectable()
export class TelegramClientFactory implements TelegramClientFactoryPort {
  create(params: {
    apiId: number;
    apiHash: string;
    session: string;
  }): TelegramClientPort {
    return new TeleprotoTelegramClient(params);
  }
}

/**
 * Retries have one owner per phase: `connect()` makes a single attempt and
 * `TelegramConnectRetry` owns the backoff until the first connection; once
 * connected, teleproto's auto-reconnect owns every reconnection and reports
 * it through `connectionState()`.
 */
class TeleprotoTelegramClient implements TelegramClientPort {
  private readonly logger = new Logger(TeleprotoTelegramClient.name);
  private readonly client: TelegramClient<StringSession>;
  private state: TelegramConnectionState = 'disconnected';

  constructor(params: { apiId: number; apiHash: string; session: string }) {
    this.client = new TelegramClient(
      new StringSession(params.session),
      params.apiId,
      params.apiHash,
      {
        appVersion: 'ebalumba-back',
        baseLogger: teleprotoLogger(this.logger),
        autoReconnect: true,
        connectionRetries: 1,
        reconnectRetries: Infinity,
        retryDelay: TELEGRAM_RETRY_DELAY_MS,
        timeout: 10,
      },
    );
    this.client.updates.on('connectionState', (update, next) => {
      this.state = connectionStateName(update.state);
      this.logger.log(
        JSON.stringify({
          event: 'telegram_adapter_connection_state',
          state: this.state,
        }),
      );
      return next();
    });
  }

  async connect(): Promise<void> {
    await this.client.connect();
    this.state = 'connected';
  }

  connectionState(): TelegramConnectionState {
    return this.state;
  }

  async isAuthorized(): Promise<boolean> {
    return this.client.checkAuthorization();
  }

  async fetchMessages(
    channel: string,
    options: TelegramFetchMessagesOptions,
  ): Promise<TelegramMessageLike[]> {
    const messages: TelegramMessageLike[] = [];
    for await (const message of this.client.iterMessages(channel, {
      limit: options.limit,
      minId: options.afterMessageId ?? 0,
      offsetId: options.offsetId ?? 0,
      reverse: options.afterMessageId !== null,
    })) {
      const publishedAt = telegramDate(message.date);
      if (
        !options.afterMessageId &&
        publishedAt &&
        publishedAt < options.since
      ) {
        break;
      }
      messages.push(message);
    }

    return messages;
  }

  watchMessages(
    channel: string,
    handler: (event: TelegramWatchEvent) => Promise<void>,
  ): () => void {
    const stopMessages = this.client.updates.watch(
      channel,
      async (update) => {
        const message = extractUpdateMessage(update);
        if (message) {
          await handler({ kind: 'message', message });
        }
      },
      { events: ['newChannelMessage', 'editChannelMessage'] },
    );
    const stopDeletes = this.client.updates.watch(
      channel,
      async (update) => {
        const messageIds = extractDeletedMessageIds(update);
        if (messageIds.length > 0) {
          await handler({ kind: 'deleted', messageIds });
        }
      },
      { events: 'deleteChannelMessages' },
    );
    return () => {
      stopMessages();
      stopDeletes();
    };
  }

  async disconnect(): Promise<void> {
    await this.client.disconnect();
    this.state = 'disconnected';
  }
}

function connectionStateName(state: number): TelegramConnectionState {
  if (state === UpdateConnectionState.connected) {
    return 'connected';
  }
  if (state === UpdateConnectionState.broken) {
    return 'broken';
  }
  return 'disconnected';
}

function extractDeletedMessageIds(update: unknown): string[] {
  if (
    typeof update !== 'object' ||
    update === null ||
    !('messages' in update) ||
    !Array.isArray(update.messages)
  ) {
    return [];
  }

  return update.messages
    .map((value) => {
      if (typeof value === 'number' && Number.isSafeInteger(value)) {
        return String(value);
      }
      if (typeof value === 'bigint') {
        return value.toString();
      }
      if (typeof value === 'string' && value.trim().length > 0) {
        return value.trim();
      }
      return null;
    })
    .filter((value): value is string => value !== null);
}

function extractUpdateMessage(update: unknown): TelegramMessageLike | null {
  if (
    typeof update === 'object' &&
    update !== null &&
    'message' in update &&
    typeof update.message === 'object' &&
    update.message !== null
  ) {
    return update.message as TelegramMessageLike;
  }
  return null;
}
