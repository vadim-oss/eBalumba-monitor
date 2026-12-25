import { existsSync } from 'fs';
import { join } from 'path';
import { Injectable, Logger } from '@nestjs/common';
import { resolveBackendPath } from '../../common/backend-root';
import { AppConfig } from '../../common/config/app-config.service';
import { EMBEDDING_PROVIDER_NAMES } from '../../rag/rag.constants';
import type { EmbeddingProvider } from '../interfaces/embedding.provider';
import {
  applyE5DocumentPrefix,
  applyE5QueryPrefix,
} from '../embeddings/e5-prefix';
import {
  assertEmbeddingDimension,
  EmbeddingUnavailableError,
  l2Normalize,
} from '../embeddings/embedding-vector';

type FeatureExtractor = (
  text: string,
  options: { pooling: 'mean'; normalize: boolean },
) => Promise<{ data: ArrayLike<number> }>;

@Injectable()
export class LocalTransformersEmbeddingProvider implements EmbeddingProvider {
  readonly name = EMBEDDING_PROVIDER_NAMES.local;
  private readonly logger = new Logger(LocalTransformersEmbeddingProvider.name);
  private extractor: FeatureExtractor | null = null;
  private loadPromise: Promise<FeatureExtractor> | null = null;
  private unavailable: EmbeddingUnavailableError | null = null;

  constructor(private readonly appConfig: AppConfig) {}

  embedDocument(text: string): Promise<number[]> {
    return this.embedPrefixed(
      applyE5DocumentPrefix(this.appConfig.ai.embeddingModel(), text),
    );
  }

  async embedDocumentBatch(texts: string[]): Promise<number[][]> {
    const vectors: number[][] = [];
    for (const text of texts) {
      vectors.push(await this.embedDocument(text));
    }
    return vectors;
  }

  embedQuery(text: string): Promise<number[]> {
    return this.embedPrefixed(
      applyE5QueryPrefix(this.appConfig.ai.embeddingModel(), text),
    );
  }

  private async embedPrefixed(prefixed: string): Promise<number[]> {
    const extractor = await this.ensureExtractor();
    const output = await extractor(prefixed, {
      pooling: 'mean',
      normalize: true,
    });
    const vector = l2Normalize(Array.from(output.data));
    assertEmbeddingDimension(vector, this.appConfig.ai.embeddingDimensions());
    return vector;
  }

  private async ensureExtractor(): Promise<FeatureExtractor> {
    if (this.unavailable) {
      throw this.unavailable;
    }
    if (this.extractor) {
      return this.extractor;
    }
    if (!this.loadPromise) {
      this.loadPromise = this.loadExtractor().catch((error: unknown) => {
        this.unavailable = new EmbeddingUnavailableError(
          `Local embedding model unavailable: ${
            error instanceof Error ? error.message : String(error)
          }`,
          { cause: error },
        );
        // Debug: the caller that needed the vector reports the failure with
        // its own context (capture, shadow evaluation, corpus bootstrap).
        this.logger.debug(
          JSON.stringify({
            event: 'embedding_model_unavailable',
            model: this.appConfig.ai.embeddingModel(),
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        throw this.unavailable;
      });
    }
    this.extractor = await this.loadPromise;
    return this.extractor;
  }

  /**
   * Loads the model from the cache directory, downloading it there first if
   * it is missing (the Docker image ships it pre-fetched, so only a host
   * checkout downloads, once).
   */
  private async loadExtractor(): Promise<FeatureExtractor> {
    const transformers = await import('@xenova/transformers');
    const cacheDir = resolveBackendPath(this.appConfig.ai.embeddingCacheDir());
    const model = this.appConfig.ai.embeddingModel();
    transformers.env.cacheDir = cacheDir;
    transformers.env.allowLocalModels = true;
    if (!isModelCached(cacheDir, model)) {
      this.logger.log(
        `Downloading embedding model ${model} into ${cacheDir} (first use only)`,
      );
    }
    const extractor = await transformers.pipeline('feature-extraction', model);
    return extractor as unknown as FeatureExtractor;
  }
}

/** The transformers file cache keeps a model under `<cacheDir>/<model id>/`. */
function isModelCached(cacheDir: string, model: string): boolean {
  return existsSync(join(cacheDir, model, 'config.json'));
}
