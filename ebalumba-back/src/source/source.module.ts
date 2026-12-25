import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SOURCE_ADAPTERS } from '../common/tokens';
import { Source } from './entities/source.entity';
import { SourceService } from './source.service';
import { TelegramSourceAdapter } from './adapters/telegram.source-adapter';
import { SourceAdapterRegistry } from './adapters/source-adapter.registry';
import { SourceController } from './source.controller';
import { TelegramClientFactory } from './adapters/telegram-client.factory';

/**
 * Sources (type, trust weight, official flag, default region, channel
 * signatures, last-seen cursor) and the networked source adapters behind the
 * `SourceAdapter` interface, collected in `SourceAdapterRegistry`. Telegram is
 * the one adapter; `HTTP_API` sources need none, their messages are pushed
 * over HTTP. Adapters only deliver raw messages; ingestion owns what happens
 * to them.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Source])],
  controllers: [SourceController],
  providers: [
    SourceService,
    TelegramSourceAdapter,
    TelegramClientFactory,
    SourceAdapterRegistry,
    {
      provide: SOURCE_ADAPTERS,
      useFactory: (telegram: TelegramSourceAdapter) => [telegram],
      inject: [TelegramSourceAdapter],
    },
  ],
  exports: [SourceService, SourceAdapterRegistry, TypeOrmModule],
})
export class SourceModule {}
