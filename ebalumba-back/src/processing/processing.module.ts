import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { LocationAlias } from '../geo/entities/location-alias.entity';
import { Region } from '../geo/entities/region.entity';
import { ThreatGraph } from './threat.graph';
import { UnderstandingPipeline } from './understanding.pipeline';
import { DownstreamPublisher } from './downstream-publisher';
import { RetractionCoordinator } from './retraction-coordinator';
import { understandingNodeProviders } from './understanding-nodes';
import { understandingGraphProvider } from './graph/understanding-graph.provider';
import { RawMessageContextService } from './raw-message-context.service';
import { MessageUnderstandingService } from './message-understanding.service';
import { MessageUnderstandingRun } from './entities/message-understanding-run.entity';
import { RawMessageProcessingLock } from './raw-message-processing-lock';
import {
  ProcessingLockPoolCloser,
  processingLockPoolProvider,
} from './processing-lock-pool.provider';
import { ReplyContextLifecycleService } from './reply-context-lifecycle.service';
import { FailedMessageRetryService } from './failed-message-retry.service';
import { ThreatModule } from '../threat/threat.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { SourceModule } from '../source/source.module';
import { AiModule } from '../ai/ai.module';
import { GeoModule } from '../geo/geo.module';
import { RagModule } from '../rag/rag.module';
import { UnknownTermService } from './unknown-mentions/unknown-term.service';
import { UnknownTermObservation } from './unknown-mentions/unknown-term-observation.entity';
import { UnknownTermCandidate } from './unknown-mentions/unknown-term-candidate.entity';
import { MessageStructureContract } from './entities/message-structure-contract.entity';
import { SourceMessageStructureContract } from './entities/source-message-structure-contract.entity';
import { MessageStructureMatchingService } from './contracts/message-structure-matching.service';

/**
 * Message understanding: the LangGraph understanding graph behind the
 * `ThreatGraph` facade (normalisation, extraction, location resolution,
 * contracts, local RAG, LLM claim linking, confidence, validation), compiled
 * once by `understandingGraphProvider`, run records, reply-context
 * lifecycle, failed-message retries and unknown-term mining. It turns a raw
 * message into signals and hands them to the threat module.
 *
 * Boundaries: it uses RAG only through `RagModule` exports (the local
 * resolver); capture, shadow evaluation and their worker belong to RAG, which
 * does not depend back on this module. Ingestion calls in through
 * `ThreatGraph`; the bootstrap starts the exported retry worker.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      RawMessage,
      LocationAlias,
      Region,
      MessageUnderstandingRun,
      UnknownTermObservation,
      UnknownTermCandidate,
      MessageStructureContract,
      SourceMessageStructureContract,
    ]),
    ThreatModule,
    DeliveryModule,
    SourceModule,
    AiModule,
    GeoModule,
    RagModule,
  ],
  providers: [
    ...understandingNodeProviders,
    understandingGraphProvider,
    RawMessageContextService,
    MessageUnderstandingService,
    processingLockPoolProvider,
    ProcessingLockPoolCloser,
    RawMessageProcessingLock,
    ReplyContextLifecycleService,
    FailedMessageRetryService,
    UnknownTermService,
    MessageStructureMatchingService,
    UnderstandingPipeline,
    DownstreamPublisher,
    RetractionCoordinator,
    ThreatGraph,
  ],
  exports: [
    ThreatGraph,
    ReplyContextLifecycleService,
    FailedMessageRetryService,
    UnknownTermService,
  ],
})
export class ProcessingModule {}
