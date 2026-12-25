import { Module } from '@nestjs/common';
import { SeedModule } from '../../database/seed.module';
import { GeoModule } from '../../geo/geo.module';
import { IngestionModule } from '../../ingestion/ingestion.module';
import { ProcessingModule } from '../../processing/processing.module';
import { RagModule } from '../../rag/rag.module';
import { OfficialAlertModule } from '../../official-alert/official-alert.module';
import { RagBackgroundWorker } from '../../rag/rag-background.worker';
import { FailedMessageRetryService } from '../../processing/failed-message-retry.service';
import { ThreatModule } from '../../threat/threat.module';
import { ThreatExpirationService } from '../../threat/threat-expiration.service';
import { InfoExpirationService } from '../../threat/info-expiration.service';
import { ThreatOfficialAllClearService } from '../../threat/official-all-clear.service';
import { ApplicationBootstrap } from './application-bootstrap.service';
import {
  BACKGROUND_WORKERS,
  BackgroundWorker,
  BOOTSTRAP_PHASES,
  BootstrapPhase,
} from './bootstrap-phase';
import { DatabasePhase } from './phases/database.phase';
import { SeedPhase } from './phases/seed.phase';
import { IndexesPhase } from './phases/indexes.phase';
import { OfficialAlertsPhase } from './phases/official-alerts.phase';
import { IngestionPhase } from './phases/ingestion.phase';
import { WorkersPhase } from './phases/workers.phase';

/** Startup phases in run order; each one depends on the ones before it. */
const ORDERED_PHASES = [
  DatabasePhase,
  SeedPhase,
  IndexesPhase,
  OfficialAlertsPhase,
  IngestionPhase,
  WorkersPhase,
] as const;

/**
 * Background workers in start order: expiration first so stale state is
 * cleaned before retries and RAG capture produce new work.
 */
const ORDERED_WORKERS = [
  ThreatExpirationService,
  InfoExpirationService,
  ThreatOfficialAllClearService,
  FailedMessageRetryService,
  RagBackgroundWorker,
] as const;

/**
 * Wires {@link ApplicationBootstrap}: the only module that knows the startup
 * order across feature modules. Feature modules export the services it
 * starts and do not start them themselves.
 */
@Module({
  imports: [
    SeedModule,
    GeoModule,
    ThreatModule,
    ProcessingModule,
    RagModule,
    OfficialAlertModule,
    IngestionModule,
  ],
  providers: [
    ...ORDERED_PHASES,
    {
      provide: BOOTSTRAP_PHASES,
      useFactory: (...phases: BootstrapPhase[]): BootstrapPhase[] => phases,
      inject: [...ORDERED_PHASES],
    },
    {
      provide: BACKGROUND_WORKERS,
      useFactory: (...workers: BackgroundWorker[]): BackgroundWorker[] =>
        workers,
      inject: [...ORDERED_WORKERS],
    },
    ApplicationBootstrap,
  ],
})
export class BootstrapModule {}
