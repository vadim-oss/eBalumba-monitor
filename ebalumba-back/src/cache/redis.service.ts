import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { AppConfig } from '../common/config/app-config.service';
import Redis from 'ioredis';

/**
 * Entries the in-memory fallback keeps at most; writes beyond it drop the
 * oldest entry, so an unreachable Redis cannot grow the process without bound.
 */
export const MEMORY_FALLBACK_MAX_ENTRIES = 10_000;

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

/** Redis as `/health` reports it; `disabled` while the LLM answer cache is off. */
export const REDIS_STATES = ['up', 'down', 'disabled'] as const;
export type RedisState = (typeof REDIS_STATES)[number];

/**
 * String key-value store with a TTL over Redis, the store of the LLM answer
 * cache. It connects only when that cache is on (`AI_ENABLED` and
 * `AI_CACHING_ENABLED`), on first use; with the cache off it opens no
 * connection. While Redis is unreachable the service keeps the entries in
 * memory (bounded by {@link MEMORY_FALLBACK_MAX_ENTRIES}), so callers never
 * wait for the connection; the two stores are not synchronised.
 */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client: Redis | null = null;
  private readonly memory = new Map<string, MemoryEntry>();
  private readonly enabled: boolean;

  constructor(private readonly appConfig: AppConfig) {
    this.enabled =
      this.appConfig.ai.enabled() && this.appConfig.ai.cachingEnabled();
  }

  async get(key: string): Promise<string | null> {
    const client = this.connectedClient();
    if (client) {
      return client.get(key);
    }
    const row = this.memory.get(key);
    if (!row || row.expiresAt <= Date.now()) {
      this.memory.delete(key);
      return null;
    }
    return row.value;
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    const client = this.connectedClient();
    if (client) {
      await client.set(key, value, 'EX', ttlSeconds);
      return;
    }
    this.memory.delete(key);
    this.evictForWrite();
    this.memory.set(key, {
      value,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  async del(key: string): Promise<void> {
    const client = this.connectedClient();
    if (client) {
      await client.del(key);
      return;
    }
    this.memory.delete(key);
  }

  async healthCheck(): Promise<RedisState> {
    if (!this.enabled) {
      return 'disabled';
    }
    const client = this.connectedClient();
    if (!client) {
      return 'down';
    }
    try {
      return (await client.ping()) === 'PONG' ? 'up' : 'down';
    } catch {
      return 'down';
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.client?.disconnect();
  }

  /**
   * The client when it is ready; null while disabled, connecting or
   * unreachable. The first call with the cache on opens the connection.
   */
  private connectedClient(): Redis | null {
    if (!this.enabled) {
      return null;
    }
    if (!this.client) {
      this.client = this.connect();
    }
    return this.client.status === 'ready' ? this.client : null;
  }

  private connect(): Redis {
    const client = new Redis({
      host: this.appConfig.redis.host(),
      port: this.appConfig.redis.port(),
      maxRetriesPerRequest: 1,
      lazyConnect: true,
    });
    void client.connect().catch((error: unknown) => {
      this.logger.warn(
        `Redis unavailable, using in-memory fallback: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
    return client;
  }

  /** Drops expired entries; when the map is still full, the oldest written entry. */
  private evictForWrite(): void {
    if (this.memory.size < MEMORY_FALLBACK_MAX_ENTRIES) {
      return;
    }
    const now = Date.now();
    for (const [key, entry] of this.memory) {
      if (entry.expiresAt <= now) {
        this.memory.delete(key);
      }
    }
    if (this.memory.size >= MEMORY_FALLBACK_MAX_ENTRIES) {
      const oldest = this.memory.keys().next();
      if (!oldest.done) {
        this.memory.delete(oldest.value);
      }
    }
  }
}
