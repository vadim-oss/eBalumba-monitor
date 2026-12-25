import { existsSync } from 'fs';
import { resolve } from 'path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { EmbeddingUnavailableError } from '../../../ai/embeddings/embedding-vector';
import type { EmbeddingProvider } from '../../../ai/interfaces/embedding.provider';
import { AppConfig } from '../../../common/config/app-config.service';
import { EMBEDDING_PROVIDER } from '../../../common/tokens';
import {
  installLanguageDictionary,
  loadLanguageDictionary,
} from '../../../processing/dictionaries/language-dictionary';
import {
  CorpusBootstrapService,
  DEFAULT_CORPUS_DATASET_VERSION,
  LABELED_MESSAGES_FILE,
} from '../../../rag/corpus/corpus-bootstrap.service';
import { corpusInputsHash } from '../../../rag/corpus/corpus-inputs-hash';
import { RagCorpusRevisionService } from '../../../rag/rag-corpus-revision.service';
import {
  SeedContext,
  SeedStep,
  SeedStepResult,
  seedStepResult,
} from '../seed-step';

/** Text embedded once to find out whether the embedding provider works. */
const EMBEDDING_PROBE_TEXT = 'embedding availability probe';

/**
 * Stores `rag/labeled-messages.jsonl` as the RAG corpus (TRAIN rows
 * VERIFIED, GOLDEN_HOLDOUT rows held out) with the same service as
 * `rag:corpus:bootstrap`, so a fresh database resolves through Local RAG
 * without a manual step. Runs last: the plan resolves the seeded regions,
 * aliases and sources.
 *
 * The inputs hash (see {@link corpusInputsHash}) stored on the corpus state
 * makes an ordinary boot a no-op that neither plans the file nor loads the
 * embedding model; only changed inputs re-run the (row-idempotent)
 * bootstrap. Off with `RAG_CORPUS_BOOTSTRAP_ON_BOOT=false`.
 *
 * Embeddings that cannot be computed (no network for the first model
 * download, a missing API key) do not stop startup: the step logs one
 * warning, stores nothing and leaves the hash unset, so the next boot tries
 * again; everything else (an invalid file, a database error) aborts startup
 * like any other seed step.
 */
@Injectable()
export class RagCorpusStep implements SeedStep {
  readonly name = 'rag corpus';
  private readonly logger = new Logger(RagCorpusStep.name);

  constructor(
    private readonly corpus: CorpusBootstrapService,
    private readonly corpusState: RagCorpusRevisionService,
    @Inject(EMBEDDING_PROVIDER) private readonly embeddings: EmbeddingProvider,
    private readonly appConfig: AppConfig,
  ) {}

  async run(context: SeedContext): Promise<SeedStepResult> {
    const file = resolve(context.seedDir, LABELED_MESSAGES_FILE);
    if (!this.appConfig.rag.corpusBootstrapOnBoot() || !existsSync(file)) {
      return seedStepResult();
    }
    const datasetVersion = DEFAULT_CORPUS_DATASET_VERSION;
    const inputsHash = await corpusInputsHash({
      seedDir: context.seedDir,
      file,
      datasetVersion,
      embeddingProvider: this.appConfig.ai.embeddingProviderName(),
      embeddingModel: this.appConfig.ai.embeddingModel(),
      embeddingDimensions: this.appConfig.ai.embeddingDimensions(),
    });
    if (inputsHash === (await this.corpusState.bootstrapInputsHash())) {
      return seedStepResult({
        unchanged: await this.corpus.storedRowCount(datasetVersion),
      });
    }
    if (!(await this.embeddingsAvailable())) {
      return seedStepResult();
    }
    // Seeding precedes the indexes phase, which installs the dictionary for
    // live processing; the corpus must be understood with the same one.
    installLanguageDictionary(loadLanguageDictionary(context.seedDir));
    const report = await this.corpus.bootstrap({ file, datasetVersion });
    await this.corpusState.recordBootstrap(inputsHash);
    return seedStepResult({
      inserted: report.inserted,
      updated: report.updated,
      unchanged: report.unchanged,
      deleted: report.retracted,
    });
  }

  /** Checked before anything is written, so an outage stores no partial corpus. */
  private async embeddingsAvailable(): Promise<boolean> {
    try {
      await this.embeddings.embedDocument(EMBEDDING_PROBE_TEXT);
      return true;
    } catch (error) {
      if (!(error instanceof EmbeddingUnavailableError)) {
        throw error;
      }
      this.logger.warn(
        JSON.stringify({
          event: 'rag_corpus_bootstrap_skipped',
          reason: 'embeddings_unavailable',
          embeddingProvider: this.embeddings.name,
          error: error.message,
          hint: 'Local RAG has no corpus until it is stored: restart once the embedding provider is reachable, or run rag:corpus:bootstrap',
        }),
      );
      return false;
    }
  }
}
