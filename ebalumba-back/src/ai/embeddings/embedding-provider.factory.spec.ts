import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../common/config/app-config.service';
import { loadConfiguration } from '../../common/config/configuration';
import { LocalTransformersEmbeddingProvider } from '../providers/local-transformers.embedding-provider';
import { OpenAiEmbeddingProvider } from '../providers/openai.embedding-provider';
import { EmbeddingProviderFactory } from './embedding-provider.factory';

const DB = { POSTGRES_USER: 'u', POSTGRES_PASSWORD: 'p', POSTGRES_DB: 'd' };

function appConfigOf(env: Record<string, string>): AppConfig {
  return new AppConfig(
    new ConfigService(loadConfiguration({ ...DB, ...env })) as never,
  );
}

describe('EmbeddingProviderFactory', () => {
  it('builds the local E5 provider by default', () => {
    const appConfig = appConfigOf({});
    const provider = new EmbeddingProviderFactory(appConfig).create();

    expect(provider).toBeInstanceOf(LocalTransformersEmbeddingProvider);
    expect(provider.name).toBe(appConfig.ai.embeddingProviderName());
    expect(appConfig.ai.embeddingModel()).toBe('Xenova/multilingual-e5-small');
  });

  it('builds the OpenAI provider with text-embedding-3-small at 384 dimensions', () => {
    const appConfig = appConfigOf({
      AI_EMBEDDING_PROVIDER: 'openai',
      AI_OPENAI_API_KEY: 'sk-test',
    });
    const provider = new EmbeddingProviderFactory(appConfig).create();

    expect(provider).toBeInstanceOf(OpenAiEmbeddingProvider);
    expect(provider.name).toBe('openai');
    expect(provider.name).toBe(appConfig.ai.embeddingProviderName());
    expect(appConfig.ai.embeddingModel()).toBe('text-embedding-3-small');
    expect(appConfig.ai.embeddingDimensions()).toBe(384);
  });

  it('keeps an explicit AI_EMBEDDING_MODEL', () => {
    const appConfig = appConfigOf({
      AI_EMBEDDING_PROVIDER: 'openai',
      AI_OPENAI_API_KEY: 'sk-test',
      AI_EMBEDDING_MODEL: 'text-embedding-3-large',
    });
    expect(appConfig.ai.embeddingModel()).toBe('text-embedding-3-large');
  });
});
