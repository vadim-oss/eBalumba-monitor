import { Global, Module } from '@nestjs/common';
import { RedisService } from './redis.service';

/**
 * Redis connection (`RedisService`), used only as the LLM answer cache. When
 * Redis is unreachable the cache falls back to a bounded process-memory
 * store. Live events go to clients over in-process SSE, not through Redis.
 * Global because it is shared infrastructure like the configuration: several
 * feature modules need the one connection and none owns it.
 */
@Global()
@Module({
  providers: [RedisService],
  exports: [RedisService],
})
export class CacheModule {}
