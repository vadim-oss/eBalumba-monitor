import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { EmbeddingModule } from '../ai/embeddings/embedding.module';
import { RagExperience } from './entities/rag-experience.entity';
import { RagCorpusState } from './entities/rag-corpus-state.entity';
import { RagShadowEvaluation } from './entities/rag-shadow-evaluation.entity';
import { RagWorkerDeferral } from './entities/rag-worker-deferral.entity';
import { RagExperienceQueryRepository } from './rag-experience.query.repository';
import { RagExperienceWriteRepository } from './rag-experience.write.repository';
import { RagExperiencePromotionRepository } from './rag-experience.promotion.repository';
import { RagWorkerDeferralRepository } from './rag-worker-deferral.repository';
import { RagSchema } from './rag-schema';
import { RagTextCanonicalizer } from './rag-text-canonicalizer';
import { RagCorpusRevisionService } from './rag-corpus-revision.service';
import { RagShadowMetricsService } from './rag-shadow-metrics.service';
import { RagLocalResolutionService } from './rag-local-resolution.service';
import { RagExperienceCaptureService } from './rag-experience-capture.service';
import { RagShadowEvaluationService } from './rag-shadow-evaluation.service';
import { RagBackgroundWorker } from './rag-background.worker';

/**
 * Verified-experience RAG: the experience corpus (capture, promotion,
 * retrieval, corpus revision), live local resolution, shadow evaluation and
 * the background worker that captures and shadow-evaluates completed
 * understanding runs.
 *
 * Boundaries: RAG reads understanding runs and raw messages (their entities)
 * but depends on no processing service, so the processing module imports
 * this one and never the other way round. Consumers get only what they use:
 * the pipeline the local resolver, the bootstrap the worker, health and
 * insights the schema check and shadow metrics, the shadow replay
 * CLI the shadow evaluator and corpus revision, the corpus module (labeled
 * corpus bootstrap and golden eval) capture, canonicalizer and the write and
 * promotion repositories. Not global: every consumer imports it.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      RagExperience,
      RagCorpusState,
      RagShadowEvaluation,
      RagWorkerDeferral,
      MessageUnderstandingRun,
      RawMessage,
    ]),
    EmbeddingModule,
  ],
  providers: [
    RagExperienceQueryRepository,
    RagExperienceWriteRepository,
    RagExperiencePromotionRepository,
    RagWorkerDeferralRepository,
    RagSchema,
    RagTextCanonicalizer,
    RagCorpusRevisionService,
    RagShadowMetricsService,
    RagLocalResolutionService,
    RagExperienceCaptureService,
    RagShadowEvaluationService,
    RagBackgroundWorker,
  ],
  exports: [
    RagLocalResolutionService,
    RagShadowEvaluationService,
    RagCorpusRevisionService,
    RagTextCanonicalizer,
    RagExperienceCaptureService,
    RagExperienceWriteRepository,
    RagExperiencePromotionRepository,
    RagExperienceQueryRepository,
    RagShadowMetricsService,
    RagSchema,
    RagBackgroundWorker,
  ],
})
export class RagModule {}
