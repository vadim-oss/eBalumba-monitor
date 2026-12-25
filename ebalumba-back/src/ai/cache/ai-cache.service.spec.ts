import { AiCacheService } from './ai-cache.service';
import { RedisService } from '../../cache/redis.service';
import { AppConfig } from '../../common/config/app-config.service';

describe('AiCacheService', () => {
  it('builds a stable key that ignores object key order', () => {
    const cache = new AiCacheService(
      {} as RedisService,
      { ai: { cacheTtlSec: () => 43200 } } as unknown as AppConfig,
    );
    const left = cache.buildKey({
      provider: 'gemini',
      model: 'm',
      promptId: 'ambiguity-resolution',
      promptVersion: 2,
      schemaVersion: '2:evidence',
      normalizedText: 'riverton',
      relevantContext: { b: 1, a: 2 },
      generationParameters: { thinkingSummaries: 'auto' },
    });
    const right = cache.buildKey({
      generationParameters: { thinkingSummaries: 'auto' },
      relevantContext: { a: 2, b: 1 },
      normalizedText: 'riverton',
      schemaVersion: '2:evidence',
      promptVersion: 2,
      promptId: 'ambiguity-resolution',
      model: 'm',
      provider: 'gemini',
    });
    expect(left).toBe(right);
  });

  it('stores an answer in Redis under the prefixed key with the cache TTL', async () => {
    const set = jest.fn(async () => undefined);
    const cache = new AiCacheService(
      { set } as unknown as RedisService,
      { ai: { cacheTtlSec: () => 60 } } as unknown as AppConfig,
    );
    await cache.set('key-1', 'answer');
    expect(set).toHaveBeenCalledWith('ai:key-1', 'answer', 60);
  });
});
