import { Module } from '@nestjs/common';
import { EMBEDDING_PROVIDER } from '../../common/tokens';
import { EmbeddingProviderFactory } from './embedding-provider.factory';

/**
 * Text embeddings behind the `EMBEDDING_PROVIDER` token, built once by
 * `EmbeddingProviderFactory` from `AI_EMBEDDING_PROVIDER`. Kept apart from
 * `AiModule` because its consumers (the RAG module and read-only CLI
 * contexts) need vectors only, not chat models, budgets or the LLM cache.
 */
@Module({
  providers: [
    EmbeddingProviderFactory,
    {
      provide: EMBEDDING_PROVIDER,
      useFactory: (factory: EmbeddingProviderFactory) => factory.create(),
      inject: [EmbeddingProviderFactory],
    },
  ],
  exports: [EMBEDDING_PROVIDER],
})
export class EmbeddingModule {}
