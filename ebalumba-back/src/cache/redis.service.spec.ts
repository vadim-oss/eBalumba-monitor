import { Logger } from '@nestjs/common';
import type { AppConfig } from '../common/config/app-config.service';
import { MEMORY_FALLBACK_MAX_ENTRIES, RedisService } from './redis.service';

const connections = { opened: 0 };

jest.mock('ioredis', () => ({
  __esModule: true,
  default: class UnreachableRedis {
    status = 'wait';
    connect(): Promise<void> {
      connections.opened += 1;
      return Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:6380'));
    }
    disconnect(): void {
      this.status = 'end';
    }
  },
}));

function config(aiEnabled: boolean, cachingEnabled: boolean): AppConfig {
  return {
    ai: { enabled: () => aiEnabled, cachingEnabled: () => cachingEnabled },
    redis: { host: () => '127.0.0.1', port: () => 6380 },
  } as unknown as AppConfig;
}

const appConfig = config(true, true);

describe('RedisService with the LLM answer cache off', () => {
  it.each([
    [false, true],
    [true, false],
  ])(
    'opens no connection (AI_ENABLED=%s, AI_CACHING_ENABLED=%s) and reports disabled',
    async (aiEnabled, cachingEnabled) => {
      connections.opened = 0;
      const service = new RedisService(config(aiEnabled, cachingEnabled));

      await service.set('k', 'v', 10);
      await expect(service.get('k')).resolves.toBe('v');
      await expect(service.healthCheck()).resolves.toBe('disabled');
      expect(connections.opened).toBe(0);
      await service.onModuleDestroy();
    },
  );
});

describe('RedisService in-memory fallback', () => {
  let warn: jest.SpyInstance;
  let service: RedisService;

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    service = new RedisService(appConfig);
  });

  afterEach(async () => {
    await service.onModuleDestroy();
    warn.mockRestore();
    jest.useRealTimers();
  });

  it('stores and reads values with a TTL while Redis is unreachable', async () => {
    jest.useFakeTimers();
    await service.set('k', 'v', 10);

    await expect(service.get('k')).resolves.toBe('v');
    jest.advanceTimersByTime(10_001);
    await expect(service.get('k')).resolves.toBeNull();
  });

  it('connects on first use, deletes and reports down while unreachable', async () => {
    connections.opened = 0;
    await service.set('k', 'v', 10);
    await service.del('k');

    await expect(service.get('k')).resolves.toBeNull();
    await expect(service.healthCheck()).resolves.toBe('down');
    expect(connections.opened).toBe(1);
  });

  it('caps the fallback: expired entries go first, then the oldest write', async () => {
    jest.useFakeTimers();
    await service.set('expiring', 'x', 1);
    jest.advanceTimersByTime(2_000);
    for (let index = 1; index < MEMORY_FALLBACK_MAX_ENTRIES; index += 1) {
      await service.set(`k${index}`, 'v', 60);
    }

    // Full: the expired entry makes room, every live entry stays.
    await service.set('overflow-1', 'v', 60);
    await expect(service.get('expiring')).resolves.toBeNull();
    await expect(service.get('k1')).resolves.toBe('v');
    await expect(service.get('overflow-1')).resolves.toBe('v');

    // Full of live entries: the oldest write goes, the rest stay.
    await service.set('overflow-2', 'v', 60);
    await expect(service.get('k1')).resolves.toBeNull();
    await expect(service.get('k2')).resolves.toBe('v');
    await expect(service.get('overflow-1')).resolves.toBe('v');
    await expect(service.get('overflow-2')).resolves.toBe('v');
  });
});
