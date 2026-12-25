import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import configuration from './common/config/configuration';
import { CommonModule } from './common/common.module';
import { DatabaseModule } from './database/database.module';
import { CacheModule } from './cache/cache.module';
import { RagModule } from './rag/rag.module';
import { SourceModule } from './source/source.module';
import { GeoModule } from './geo/geo.module';
import { ThreatModule } from './threat/threat.module';
import { DeliveryModule } from './delivery/delivery.module';
import { OfficialAlertModule } from './official-alert/official-alert.module';
import { AiModule } from './ai/ai.module';
import { ProcessingModule } from './processing/processing.module';
import { IngestionModule } from './ingestion/ingestion.module';
import { InstallationModule } from './installation/installation.module';
import { PreferencesModule } from './preferences/preferences.module';
import { HealthModule } from './health/health.module';
import { InsightsModule } from './insights/insights.module';
import { BootstrapModule } from './common/bootstrap/bootstrap.module';

/**
 * The application: every feature module plus `BootstrapModule`, which runs
 * migrations, seeds and starts providers, ingestion and workers in order.
 * Module dependencies are checked by `module-boundaries.spec.ts`.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [configuration],
    }),
    CommonModule,
    DatabaseModule.forRoot(),
    CacheModule,
    RagModule,
    SourceModule,
    GeoModule,
    OfficialAlertModule,
    DeliveryModule,
    ThreatModule,
    AiModule,
    ProcessingModule,
    IngestionModule,
    InstallationModule,
    PreferencesModule,
    HealthModule,
    InsightsModule,
    BootstrapModule,
  ],
})
export class AppModule {}
