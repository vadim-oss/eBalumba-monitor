import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GeoModule } from '../../geo/geo.module';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { MessageUnderstandingRun } from '../../processing/entities/message-understanding-run.entity';
import { Source } from '../../source/entities/source.entity';
import { RagExperience } from '../entities/rag-experience.entity';
import { RagModule } from '../rag.module';
import { CorpusBootstrapService } from './corpus-bootstrap.service';
import { CorpusDatasetExporter } from './corpus-dataset-export';
import { CorpusGoldenEvaluator } from './corpus-golden-eval';

/**
 * The labeled RAG corpus: bootstrap of a reviewed labeled-message file into
 * VERIFIED and GOLDEN_HOLDOUT experiences, the golden evaluation against the
 * live corpus and the export of that corpus for the offline evaluators.
 *
 * Boundaries: it runs the deterministic understanding nodes as plain classes
 * over the location index of `GeoModule` and stores through `RagModule`
 * (capture, write and promotion repositories); it never imports the
 * processing module, so no contract, LLM or agent can take part. The CLI
 * imports it for the corpus commands, and the seed module for the startup
 * bootstrap of the committed labeled file.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      RagExperience,
      MessageUnderstandingRun,
      RawMessage,
      Source,
    ]),
    GeoModule,
    RagModule,
  ],
  providers: [
    CorpusBootstrapService,
    CorpusGoldenEvaluator,
    CorpusDatasetExporter,
  ],
  exports: [
    CorpusBootstrapService,
    CorpusGoldenEvaluator,
    CorpusDatasetExporter,
  ],
})
export class RagCorpusModule {}
