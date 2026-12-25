import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { SourceAdapterRegistry } from '../source/adapters/source-adapter.registry';
import { IngestionService } from './ingestion.service';
import { RawMessageHandler } from '../source/interfaces/source-adapter.interface';

/**
 * Connects every enabled source adapter to {@link IngestionService}. Started
 * by the application bootstrap once sources, contracts and indexes are
 * seeded, so the first incoming message (including a backfill of missed
 * messages) is resolved against complete reference data. Sources without an
 * adapter (`HTTP_API`) are fed through the demo ingestion endpoints.
 */
@Injectable()
export class IngestionBootstrap implements OnModuleDestroy {
  private readonly logger = new Logger(IngestionBootstrap.name);

  constructor(
    private readonly adapters: SourceAdapterRegistry,
    private readonly ingestion: IngestionService,
  ) {}

  /**
   * Starts the enabled adapters and returns a one-line summary naming only
   * the adapters that ingest. Adapters connect in the background: a slow or
   * failing connection must not hold up startup.
   */
  start(): Promise<string> {
    const handler: RawMessageHandler = async (message) => {
      await this.ingestion.handleIncoming(message);
    };

    const started: string[] = [];
    const disabled: string[] = [];
    for (const adapter of this.adapters.getAll()) {
      if (!adapter.enabled()) {
        disabled.push(`${adapter.enabledBy}=false`);
        continue;
      }
      void adapter.start(handler).catch((error: unknown) => {
        this.logger.error(
          JSON.stringify({
            event: 'source_adapter_start_failed',
            sourceType: adapter.sourceType,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      });
      started.push(`${adapter.sourceType} (connecting)`);
    }
    const disabledNote = disabled.length > 0 ? ` (${disabled.join(', ')})` : '';
    return Promise.resolve(
      started.length > 0
        ? `Ingestion started: ${started.join(', ')}${disabledNote}`
        : `No source adapter enabled${disabledNote}; messages arrive through POST /api/v1/demo/messages`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all(this.adapters.getAll().map((adapter) => adapter.stop()));
  }
}
