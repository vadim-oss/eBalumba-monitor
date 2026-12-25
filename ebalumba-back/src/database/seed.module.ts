import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Source } from '../source/entities/source.entity';
import { Region } from '../geo/entities/region.entity';
import { LocationAlias } from '../geo/entities/location-alias.entity';
import { ThreatTypeConfig } from '../threat/entities/threat-type-config.entity';
import { RegionGeoSeedService } from './seed/region-geo-seed.service';
import { RegionGeoSeedWriter } from './seed/region-geo-seed.writer';
import { SourceSeedService } from './seed/source-seed.service';
import { LocationAliasSyncService } from './seed/location-alias-sync.service';
import { ThreatDetectionRuleSyncService } from './seed/threat-detection-rule-sync.service';
import { OfficialAlertModule } from '../official-alert/official-alert.module';
import { GeoModule } from '../geo/geo.module';
import { ThreatModule } from '../threat/threat.module';
import { ThreatDetectionRule } from '../threat/entities/threat-detection-rule.entity';
import { MessageStructureContract } from '../processing/entities/message-structure-contract.entity';
import { SourceMessageStructureContract } from '../processing/entities/source-message-structure-contract.entity';
import { MessageStructureContractSyncService } from './seed/message-structure-contract-sync.service';
import { SeedRunner } from './seed/seed-runner';
import { SEED_STEPS, SeedStep } from './seed/seed-step';
import { ThreatTypesStep } from './seed/steps/threat-types.step';
import { RegionsStep } from './seed/steps/regions.step';
import { AliasesStep } from './seed/steps/aliases.step';
import { DetectionRulesStep } from './seed/steps/detection-rules.step';
import { SourcesStep } from './seed/steps/sources.step';
import { ContractsStep } from './seed/steps/contracts.step';
import { RagCorpusStep } from './seed/steps/rag-corpus.step';
import { EmbeddingModule } from '../ai/embeddings/embedding.module';
import { RagModule } from '../rag/rag.module';
import { RagCorpusModule } from '../rag/corpus/rag-corpus.module';

/**
 * Seed steps in run order: aliases need regions, contract bindings need
 * sources, and the RAG corpus is planned against all of them.
 */
const ORDERED_SEED_STEPS = [
  ThreatTypesStep,
  RegionsStep,
  AliasesStep,
  DetectionRulesStep,
  SourcesStep,
  ContractsStep,
  RagCorpusStep,
] as const;

/**
 * Seeds reference data from the seed directory (`SEED_DIR`) through
 * {@link SeedRunner}: threat types, regions, aliases, detection rules,
 * sources, message structure contracts and the labeled RAG corpus.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Source,
      Region,
      LocationAlias,
      ThreatTypeConfig,
      ThreatDetectionRule,
      MessageStructureContract,
      SourceMessageStructureContract,
    ]),
    OfficialAlertModule,
    GeoModule,
    ThreatModule,
    EmbeddingModule,
    RagModule,
    RagCorpusModule,
  ],
  providers: [
    ...ORDERED_SEED_STEPS,
    {
      provide: SEED_STEPS,
      useFactory: (...steps: SeedStep[]): SeedStep[] => steps,
      inject: [...ORDERED_SEED_STEPS],
    },
    SeedRunner,
    RegionGeoSeedService,
    RegionGeoSeedWriter,
    SourceSeedService,
    LocationAliasSyncService,
    ThreatDetectionRuleSyncService,
    MessageStructureContractSyncService,
  ],
  exports: [
    SeedRunner,
    LocationAliasSyncService,
    ThreatDetectionRuleSyncService,
    MessageStructureContractSyncService,
  ],
})
export class SeedModule {}
