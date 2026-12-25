import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { Region } from '../geo/entities/region.entity';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { OfficialAlertModule } from '../official-alert/official-alert.module';
import { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import { ProcessingModule } from '../processing/processing.module';
import { RagModule } from '../rag/rag.module';
import { Source } from '../source/entities/source.entity';
import { Signal } from '../threat/entities/signal.entity';
import { ThreatEventEvidence } from '../threat/entities/threat-event-evidence.entity';
import { ThreatEvent } from '../threat/entities/threat-event.entity';
import { InsightsController } from './insights.controller';
import { MessageRunInsightsService } from './message-run-insights.service';
import { RuntimeInsightsService } from './runtime-insights.service';
import { PipelineInsightsService } from './pipeline/pipeline-insights.service';

/**
 * Read-only HTTP surface over per-period pipeline numbers (from the stored
 * runs), RAG shadow metrics, unknown-term mining, the stored understanding of
 * one message and the available resolution paths. It
 * owns no state: it reads the services of the AI, processing, RAG and
 * official alert modules and the stored runs, signals and events.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      RawMessage,
      Source,
      MessageUnderstandingRun,
      Signal,
      ThreatEventEvidence,
      ThreatEvent,
      Region,
    ]),
    AiModule,
    ProcessingModule,
    RagModule,
    OfficialAlertModule,
  ],
  controllers: [InsightsController],
  providers: [
    MessageRunInsightsService,
    RuntimeInsightsService,
    PipelineInsightsService,
  ],
})
export class InsightsModule {}
