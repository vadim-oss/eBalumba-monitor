import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Region } from '../geo/entities/region.entity';
import { Signal } from './entities/signal.entity';
import { ThreatEvent } from './entities/threat-event.entity';
import { ThreatEventEvidence } from './entities/threat-event-evidence.entity';
import { ThreatTypeConfig } from './entities/threat-type-config.entity';
import { ThreatDetectionRule } from './entities/threat-detection-rule.entity';
import { ThreatDetectionRuleRegistry } from './detection/threat-detection-rule-registry.service';
import { ConfidenceService } from './confidence.service';
import { AggregationService } from './aggregation.service';
import { EvidenceMerger } from './evidence-merger';
import { InfoAggregationService } from './info-aggregation.service';
import { InfoService } from './info.service';
import { InfoExpirationService } from './info-expiration.service';
import { ThreatService } from './threat.service';
import { SignalService } from './signal.service';
import { ThreatController } from './threat.controller';
import { InfoController } from './info.controller';
import { CatalogController } from './catalog.controller';
import { ThreatExpirationService } from './threat-expiration.service';
import { ThreatOfficialAllClearService } from './official-all-clear.service';
import { ThreatRetractionService } from './threat-retraction.service';
import { ThreatOfficialAlertClear } from './entities/threat-official-alert-clear.entity';
import { InfoEvent } from './entities/info-event.entity';
import { InfoEventItem } from './entities/info-event-item.entity';
import { GeoModule } from '../geo/geo.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { OfficialAlertModule } from '../official-alert/official-alert.module';

/**
 * The threat-type catalogue and the detection rules are also written by the
 * seed steps (`SeedModule`), which inject these two repositories.
 */
const CATALOGUE_REPOSITORIES = TypeOrmModule.forFeature([
  ThreatTypeConfig,
  ThreatDetectionRule,
]);

/**
 * Everything after understanding: signals, aggregation into ThreatEvent and
 * InfoEvent (event keys, evidence, the event state machine, deterministic
 * confidence), retraction, TTL expiration, official all-clear, the detection
 * rule registry and the threat-type catalogue, plus the public read API for
 * hazard events, advisories and the catalogue. It never calls an LLM; the
 * processing module decides what a message means and this module decides
 * what state it changes.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Region,
      Signal,
      ThreatEvent,
      ThreatEventEvidence,
      InfoEvent,
      InfoEventItem,
      ThreatOfficialAlertClear,
    ]),
    CATALOGUE_REPOSITORIES,
    GeoModule,
    DeliveryModule,
    OfficialAlertModule,
  ],
  controllers: [ThreatController, InfoController, CatalogController],
  providers: [
    ConfidenceService,
    EvidenceMerger,
    AggregationService,
    InfoAggregationService,
    InfoService,
    InfoExpirationService,
    ThreatService,
    SignalService,
    ThreatDetectionRuleRegistry,
    ThreatExpirationService,
    ThreatOfficialAllClearService,
    ThreatRetractionService,
  ],
  exports: [
    ConfidenceService,
    AggregationService,
    InfoAggregationService,
    InfoService,
    ThreatService,
    SignalService,
    ThreatRetractionService,
    ThreatDetectionRuleRegistry,
    ThreatExpirationService,
    InfoExpirationService,
    ThreatOfficialAllClearService,
    CATALOGUE_REPOSITORIES,
  ],
})
export class ThreatModule {}
