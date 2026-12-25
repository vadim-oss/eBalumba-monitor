import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DeliveryModule } from '../delivery/delivery.module';
import { Region } from '../geo/entities/region.entity';
import { OfficialRegionAlertEntity } from './entities/official-region-alert.entity';
import { OfficialAlertService } from './official-alert.service';
import { OfficialAlertRepository } from './official-alert.repository';
import { OfficialAlertPublisher } from './official-alert.publisher';
import { OfficialAlertController } from './official-alert.controller';
import { OfficialAlertWebhookController } from './official-alert-webhook.controller';
import { DemoOfficialAlertProvider } from './providers/demo-official-alert.provider';
import { WebhookOfficialAlertProvider } from './providers/webhook-official-alert.provider';
import { DisabledOfficialAlertProvider } from './providers/disabled-official-alert.provider';
import { officialAlertProviderFactory } from './providers/official-alert-provider.factory';
import { OfficialAlertProviderRunner } from './providers/official-alert-provider.runner';

/**
 * Official alert layer: current per-region alert state, its read API and
 * SSE projection and coverage onto our regions, fed by the provider
 * strategy chosen with OFFICIAL_ALERT_PROVIDER (demo timeline, signed
 * webhook, or none; the demo timeline also opens the webhook when a secret
 * is set).
 * Imported by the threat module (official all-clear), seeding and the
 * bootstrap (provider start).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([OfficialRegionAlertEntity, Region]),
    DeliveryModule,
  ],
  controllers: [OfficialAlertController, OfficialAlertWebhookController],
  providers: [
    OfficialAlertRepository,
    OfficialAlertPublisher,
    OfficialAlertService,
    DemoOfficialAlertProvider,
    WebhookOfficialAlertProvider,
    DisabledOfficialAlertProvider,
    officialAlertProviderFactory,
    OfficialAlertProviderRunner,
  ],
  exports: [
    OfficialAlertService,
    OfficialAlertRepository,
    OfficialAlertProviderRunner,
  ],
})
export class OfficialAlertModule {}
