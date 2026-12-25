import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { RedisService } from '../../cache/redis.service';
import { AppConfig } from '../../common/config/app-config.service';
import { stableSerialize } from '../../common/logging/stable-serialize';

const KEY_PREFIX = 'ai:';

export interface AiCacheKeyParts {
  provider: string;
  model: string;
  promptId: string;
  promptVersion: number;
  schemaVersion: string;
  normalizedText: string;
  relevantContext: unknown;
  generationParameters: unknown;
}

export interface CachedStructuredPayload {
  data: unknown;
  thinkingSummary: string | null;
  usage: unknown;
  finishReason: string | null;
}

/**
 * The LLM answer cache: validated answers in Redis under a SHA-256 key, for
 * `AI_CACHE_TTL_SEC`. Nothing about the cache is stored in PostgreSQL.
 */
@Injectable()
export class AiCacheService {
  constructor(
    private readonly redis: RedisService,
    private readonly appConfig: AppConfig,
  ) {}

  buildKey(parts: AiCacheKeyParts): string {
    return createHash('sha256').update(stableSerialize(parts)).digest('hex');
  }

  private redisKey(cacheKey: string): string {
    return `${KEY_PREFIX}${cacheKey}`;
  }

  async get(cacheKey: string): Promise<string | null> {
    return this.redis.get(this.redisKey(cacheKey));
  }

  async set(cacheKey: string, value: string): Promise<void> {
    await this.redis.set(
      this.redisKey(cacheKey),
      value,
      this.appConfig.ai.cacheTtlSec(),
    );
  }

  async del(cacheKey: string): Promise<void> {
    await this.redis.del(this.redisKey(cacheKey));
  }
}
