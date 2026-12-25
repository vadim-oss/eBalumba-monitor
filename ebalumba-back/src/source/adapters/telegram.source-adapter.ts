import { Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../../common/config/app-config.service';
import {
  RawMessageHandler,
  SourceAdapter,
  SourceAdapterState,
  SourceAdapterStatus,
} from '../interfaces/source-adapter.interface';
import { RawIncomingMessage } from '../interfaces/raw-incoming-message.interface';
import { SourceType } from '../../common/enums';
import { SourceService } from '../source.service';
import {
  TelegramClientFactory,
  TelegramClientParams,
  telegramClientParams,
} from './telegram-client.factory';
import {
  TelegramClientPort,
  TelegramMessageLike,
  TelegramSource,
  TelegramWatchEvent,
} from './telegram.types';
import {
  toTelegramCursor,
  toTelegramDeletedMessage,
  toTelegramIncomingMessage,
  toTelegramSource,
} from './telegram-message.mapper';
import {
  BackfillDeliveryResult,
  collectTelegramBackfill,
  deliverTelegramBackfillMessages,
} from './telegram-backfill';
import {
  messageVersionKey,
  TelegramBackfillGate,
} from './telegram-backfill-gate';
import { TelegramConnectRetry } from './telegram-connect-retry';

@Injectable()
export class TelegramSourceAdapter implements SourceAdapter {
  readonly sourceType = SourceType.TELEGRAM;
  readonly enabledBy = 'TELEGRAM_ENABLED';
  private readonly logger = new Logger(TelegramSourceAdapter.name);
  private client: TelegramClientPort | null = null;
  private handler: RawMessageHandler | null = null;
  /** Live watchers by source id; a channel is never subscribed twice. */
  private readonly subscriptions = new Map<string, () => void>();
  /** Holds live events back while a channel's backfill runs. */
  private readonly gate = new TelegramBackfillGate();
  private readonly connectRetry = new TelegramConnectRetry(this.logger);
  private state: SourceAdapterStatus = { state: 'stopped', detail: null };

  constructor(
    private readonly appConfig: AppConfig,
    private readonly sources: SourceService,
    private readonly clientFactory: TelegramClientFactory,
  ) {}

  enabled(): boolean {
    return this.appConfig.telegram.enabled();
  }

  async start(handler: RawMessageHandler): Promise<void> {
    this.handler = handler;
    await this.startMonitoring();
  }

  /**
   * The adapter's own state; while running, a connection teleproto stopped
   * reconnecting counts as failed and a reconnecting one is reported in
   * `detail`.
   */
  status(): SourceAdapterStatus {
    if (!this.appConfig.telegram.enabled()) {
      return { state: 'disabled', detail: null };
    }
    if (this.state.state !== 'running' || !this.client) {
      return this.state;
    }
    const connection = this.client.connectionState();
    if (connection === 'broken') {
      return { state: 'failed', detail: 'Telegram connection broken' };
    }
    if (connection === 'disconnected') {
      return { state: 'running', detail: 'Telegram reconnecting' };
    }
    return this.state;
  }

  private setState(state: SourceAdapterState, detail: string | null = null) {
    this.state = { state, detail };
  }

  private async startMonitoring(): Promise<void> {
    if (!this.appConfig.telegram.enabled()) {
      this.setState('disabled');
      this.logger.debug(
        JSON.stringify({
          event: 'telegram_adapter_disabled',
          details:
            'Set TELEGRAM_ENABLED=true to activate the live subscription',
        }),
      );
      return;
    }

    const config = this.resolveConfig();
    if (!config) {
      this.setState('failed', 'invalid Telegram configuration');
      return;
    }

    this.setState('starting');
    const sources = await this.findTrustedTelegramSources();
    if (sources.length === 0) {
      this.setState('idle', 'no enabled TELEGRAM source with a channel id');
      this.logger.warn(
        JSON.stringify({
          event: 'telegram_adapter_no_trusted_sources',
          details:
            'No enabled TELEGRAM sources with externalId configured; adapter will not ingest accessible channels implicitly.',
        }),
      );
      return;
    }

    this.connectRetry.reset();
    this.client = this.clientFactory.create(config);
    if (!(await this.connectRetry.connect(this.client))) {
      if (this.state.state === 'starting') {
        this.setState(
          'failed',
          'could not connect to Telegram within the retry window',
        );
      }
      return;
    }

    if (!(await this.client.isAuthorized())) {
      this.setState('failed', 'TELEGRAM_SESSION is not authorized');
      this.logger.error(
        JSON.stringify({
          event: 'telegram_adapter_unauthorized',
          details: 'TELEGRAM_SESSION is not authorized',
        }),
      );
      await this.client.disconnect();
      this.client = null;
      return;
    }

    // Subscribe before the backfill, so nothing published while it runs is
    // missed. Live events of a channel are buffered until its backfill ends
    // and then delivered without the versions the backfill already delivered.
    this.subscribeToTrustedSources(sources);
    const reachable = await this.backfillTrustedSources(sources);
    this.setState('running');

    this.logger.log(
      JSON.stringify({
        event: 'telegram_adapter_started',
        sourceCount: reachable.length,
        unavailableCount: sources.length - reachable.length,
      }),
    );
  }

  async stop(): Promise<void> {
    this.connectRetry.cancel();
    for (const unsubscribe of this.subscriptions.values()) {
      unsubscribe();
    }
    this.subscriptions.clear();
    this.gate.clear();
    const client = this.client;
    this.client = null;
    this.handler = null;
    this.setState('stopped');
    if (client) {
      await client.disconnect();
      this.logger.log(JSON.stringify({ event: 'telegram_adapter_stopped' }));
    }
  }

  private resolveConfig(): TelegramClientParams | null {
    const params = telegramClientParams(this.appConfig);
    if (!params) {
      this.logger.error(
        JSON.stringify({
          event: 'telegram_adapter_invalid_config',
          details:
            'Set TELEGRAM_API_ID, TELEGRAM_API_HASH and TELEGRAM_SESSION when TELEGRAM_ENABLED=true',
        }),
      );
    }
    return params;
  }

  private async findTrustedTelegramSources(): Promise<TelegramSource[]> {
    const enabledSources = await this.sources.findEnabled();
    return enabledSources
      .map(toTelegramSource)
      .filter((source): source is TelegramSource => source !== null);
  }

  /**
   * Backfills every source, then delivers the live events buffered during its
   * backfill; a channel that cannot be read is logged, unsubscribed and
   * skipped instead of stopping the others. Returns the readable sources.
   */
  private async backfillTrustedSources(
    sources: TelegramSource[],
  ): Promise<TelegramSource[]> {
    const reachable: TelegramSource[] = [];
    for (const source of sources) {
      if (!source.externalId || !this.client) {
        continue;
      }
      let delivered: Set<string>;
      try {
        delivered = await this.backfillSource(source);
      } catch (error) {
        this.unsubscribe(source);
        this.gate.discard(source.id);
        this.logger.warn(
          JSON.stringify({
            event: 'telegram_adapter_source_unavailable',
            sourceId: source.id,
            sourceExternalId: source.externalId,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        continue;
      }
      reachable.push(source);
      await this.gate.release(source.id, delivered, (event) =>
        this.deliverWatchEvent(source, event),
      );
    }
    return reachable;
  }

  /** Backfills one source; returns the message versions it delivered. */
  private async backfillSource(source: TelegramSource): Promise<Set<string>> {
    const delivered = new Set<string>();
    const channel = source.externalId;
    if (!channel || !this.client) {
      return delivered;
    }
    const since = new Date(
      Date.now() - this.appConfig.processing.maxMessageAgeMs(),
    );
    const { messages, truncated } = await collectTelegramBackfill(
      this.client,
      channel,
      {
        afterMessageId: toTelegramCursor(source.lastExternalMessageId),
        since,
      },
    );
    let deliveredCount = 0;
    let complete = !truncated;
    if (messages.length > 0) {
      const result = await deliverTelegramBackfillMessages({
        messages,
        chunkSize: this.appConfig.ai.llmBatchMaxSize(),
        deliver: async (message) => {
          const outcome = await this.deliverBackfill(source, message);
          const key = messageVersionKey(message);
          if (outcome.status === 'ok' && key !== null) {
            delivered.add(key);
          }
          return outcome;
        },
        rememberCursor: (externalMessageId) =>
          this.sources.rememberCursor(source.id, externalMessageId),
      });
      deliveredCount = result.delivered;
      complete = complete && result.complete;
    }
    if (!complete) {
      this.gate.holdCursor(source.id);
    }
    this.logger.log(
      JSON.stringify({
        event: 'telegram_adapter_backfill_completed',
        sourceId: source.id,
        sourceExternalId: channel,
        delivered: deliveredCount,
        truncated,
        cursorHeld: !complete,
      }),
    );
    return delivered;
  }

  private subscribeToTrustedSources(sources: TelegramSource[]): void {
    for (const source of sources) {
      if (source.externalId && !this.subscriptions.has(source.id)) {
        this.gate.hold(source.id);
      }
      this.subscribe(source);
    }
  }

  private subscribe(source: TelegramSource): void {
    const channel = source.externalId;
    if (!channel || !this.client || this.subscriptions.has(source.id)) {
      return;
    }
    const unsubscribe = this.client.watchMessages(channel, async (event) => {
      if (!this.gate.offer(source.id, event)) {
        await this.deliverWatchEvent(source, event);
      }
    });
    this.subscriptions.set(source.id, unsubscribe);
  }

  private unsubscribe(source: TelegramSource): void {
    this.subscriptions.get(source.id)?.();
    this.subscriptions.delete(source.id);
  }

  private async deliverWatchEvent(
    source: TelegramSource,
    event: TelegramWatchEvent,
  ): Promise<void> {
    if (event.kind === 'deleted') {
      for (const messageId of event.messageIds) {
        await this.deliverIncoming(toTelegramDeletedMessage(source, messageId));
      }
      return;
    }
    await this.deliver(source, event.message);
  }

  private async deliverBackfill(
    source: TelegramSource,
    message: TelegramMessageLike,
  ): Promise<BackfillDeliveryResult> {
    const incoming = toTelegramIncomingMessage(source, message);
    if (!incoming || !this.handler) {
      return {
        externalMessageId: incoming?.externalMessageId ?? null,
        status: 'skipped',
      };
    }
    incoming.persistCursor = false;
    const delivered = await this.deliverIncoming(incoming);
    return {
      externalMessageId: incoming.externalMessageId,
      status: delivered ? 'ok' : 'failed',
    };
  }

  private async deliver(
    source: TelegramSource,
    message: TelegramMessageLike,
  ): Promise<boolean> {
    const incoming = toTelegramIncomingMessage(source, message);
    if (!incoming || !this.handler) {
      return false;
    }
    if (this.gate.isCursorHeld(source.id)) {
      incoming.persistCursor = false;
    }
    return this.deliverIncoming(incoming);
  }

  private async deliverIncoming(
    incoming: RawIncomingMessage,
  ): Promise<boolean> {
    if (!this.handler) {
      return false;
    }

    try {
      await this.handler(incoming);
      return true;
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'telegram_adapter_ingestion_failed',
          sourceId: incoming.sourceId,
          externalMessageId: incoming.externalMessageId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return false;
    }
  }
}
