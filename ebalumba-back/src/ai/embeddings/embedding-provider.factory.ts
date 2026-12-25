import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../common/config/app-config.service';
import type { EmbeddingProvider } from '../interfaces/embedding.provider';
import { LocalTransformersEmbeddingProvider } from '../providers/local-transformers.embedding-provider';
import { OpenAiEmbeddingProvider } from '../providers/openai.embedding-provider';

/**
 * Builds the embedding provider selected by `AI_EMBEDDING_PROVIDER`: the
 * in-process `@xenova/transformers` model (`local`, default) or the OpenAI
 * embeddings API (`openai`). Both produce L2-normalised vectors of the corpus
 * dimensions; each stamps its own name on stored rows, and retrieval only
 * reads rows of the configured provider and model.
 */
@Injectable()
export class EmbeddingProviderFactory {
  constructor(private readonly appConfig: AppConfig) {}

  create(): EmbeddingProvider {
    const kind = this.appConfig.ai.embeddingProvider();
    switch (kind) {
      case 'local':
        return new LocalTransformersEmbeddingProvider(this.appConfig);
      case 'openai':
        return OpenAiEmbeddingProvider.fromConfig(this.appConfig);
      default:
        throw new Error(
          `Unsupported embedding provider: ${String(kind satisfies never)}`,
        );
    }
  }
}
