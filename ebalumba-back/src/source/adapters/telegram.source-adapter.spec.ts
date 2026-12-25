import { AppConfig } from '../../common/config/app-config.service';
import { SourceType } from '../../common/enums';
import { Source } from '../entities/source.entity';
import { SourceService } from '../source.service';
import { TelegramSourceAdapter } from './telegram.source-adapter';
import { TELEGRAM_RETRY_WINDOW_MS } from './telegram-reconnect';
import {
  TelegramClientPort,
  TelegramConnectionState,
  TelegramFetchMessagesOptions,
  TelegramMessageLike,
  TelegramWatchEvent,
} from './telegram.types';

class StubTelegramClient implements TelegramClientPort {
  authorized = true;
  state: TelegramConnectionState = 'connected';
  readonly fetchMessages = jest.fn<
    Promise<TelegramMessageLike[]>,
    [string, TelegramFetchMessagesOptions]
  >();
  readonly watchMessages = jest.fn<
    () => void,
    [string, (event: TelegramWatchEvent) => Promise<void>]
  >((channel, handler) => {
    this.watchHandlers.set(channel, handler);
    return () => {
      this.watchHandlers.delete(channel);
    };
  });
  readonly disconnect = jest.fn(async () => undefined);
  readonly watchHandlers = new Map<
    string,
    (event: TelegramWatchEvent) => Promise<void>
  >();

  async connect(): Promise<void> {}

  async isAuthorized(): Promise<boolean> {
    return this.authorized;
  }

  connectionState(): TelegramConnectionState {
    return this.state;
  }
}

const TELEGRAM_LINK = 'https://t.me';
const MAX_MESSAGE_AGE_MS = 30 * 60 * 1000;
/** Unix seconds inside the age window, so backfilled fixtures are kept. */
const RECENT = Math.floor(Date.now() / 1000) - 60;

function source(overrides: Partial<Source>): Source {
  return {
    id: 'source-id',
    name: 'Source',
    type: SourceType.TELEGRAM,
    externalId: '@trusted',
    enabled: true,
    trustWeight: 0.8,
    defaultRegionId: null,
    isOfficial: false,
    lastExternalMessageId: null,
    signatures: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function createAdapter(params?: {
  enabled?: boolean;
  sources?: Source[];
  client?: StubTelegramClient;
  batchMaxSize?: number;
  rememberCursor?: jest.Mock;
}): {
  adapter: TelegramSourceAdapter;
  client: StubTelegramClient;
  factory: { create: jest.Mock };
  rememberCursor: jest.Mock;
} {
  const client = params?.client ?? new StubTelegramClient();
  const rememberCursor =
    params?.rememberCursor ?? jest.fn().mockResolvedValue(undefined);
  const appConfig = {
    telegram: {
      enabled: () => params?.enabled ?? true,
      apiId: () => '12345',
      apiHash: () => 'hash',
      session: () => 'session',
    },
    ai: {
      llmBatchMaxSize: () => params?.batchMaxSize ?? 25,
    },
    processing: {
      maxMessageAgeMs: () => MAX_MESSAGE_AGE_MS,
    },
  } as unknown as AppConfig;
  const sources = {
    findEnabled: jest.fn().mockResolvedValue(params?.sources ?? [source({})]),
    rememberCursor,
  } as unknown as SourceService;
  const factory = {
    create: jest.fn(() => client),
  };

  return {
    adapter: new TelegramSourceAdapter(appConfig, sources, factory),
    client,
    factory,
    rememberCursor,
  };
}

describe('TelegramSourceAdapter', () => {
  it('does not create a client when Telegram is disabled', async () => {
    const { adapter, factory } = createAdapter({ enabled: false });

    await adapter.start(jest.fn());

    expect(factory.create).not.toHaveBeenCalled();
  });

  it('backfills and watches only explicitly configured Telegram sources', async () => {
    const trusted = source({
      id: 'telegram-source',
      externalId: `${TELEGRAM_LINK}/trusted/`,
      lastExternalMessageId: '42',
    });
    const mock = source({
      id: 'mock-source',
      type: SourceType.DATASET,
      externalId: 'mock-a',
    });
    const client = new StubTelegramClient();
    client.fetchMessages.mockResolvedValue([
      { id: 43, message: 'hail warning', date: RECENT },
    ]);
    const { adapter } = createAdapter({
      sources: [trusted, mock],
      client,
    });
    const handler = jest.fn().mockResolvedValue(undefined);

    await adapter.start(handler);

    expect(client.fetchMessages).toHaveBeenCalledWith(
      'trusted',
      expect.objectContaining({
        afterMessageId: 42,
        limit: 100,
      }),
    );
    const [[, options]] = client.fetchMessages.mock.calls;
    expect(Date.now() - options.since.getTime()).toBeGreaterThanOrEqual(
      MAX_MESSAGE_AGE_MS,
    );
    expect(Date.now() - options.since.getTime()).toBeLessThan(
      MAX_MESSAGE_AGE_MS + 5_000,
    );
    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceId: 'telegram-source',
        externalMessageId: '43',
        text: 'hail warning',
      }),
    );
    expect(client.watchMessages).toHaveBeenCalledTimes(1);
    expect(client.watchMessages).toHaveBeenCalledWith(
      'trusted',
      expect.any(Function),
    );
  });

  it('pages a backlog larger than one fetch window', async () => {
    const client = new StubTelegramClient();
    client.fetchMessages
      .mockResolvedValueOnce(
        Array.from({ length: 100 }, (_, index) => ({
          id: 101 + index,
          message: `m-${101 + index}`,
          date: RECENT,
        })),
      )
      .mockResolvedValueOnce([{ id: 201, message: 'tail', date: RECENT + 10 }]);
    const { adapter } = createAdapter({
      client,
      sources: [source({ lastExternalMessageId: '100' })],
    });
    const handler = jest.fn().mockResolvedValue(undefined);

    await adapter.start(handler);

    expect(client.fetchMessages).toHaveBeenCalledTimes(2);
    expect(handler).toHaveBeenCalledTimes(101);
    expect(handler).toHaveBeenLastCalledWith(
      expect.objectContaining({ externalMessageId: '201', text: 'tail' }),
    );
  });

  it('delivers repeated live updates to the ingestion handler for DB dedupe', async () => {
    const client = new StubTelegramClient();
    client.fetchMessages.mockResolvedValue([]);
    const { adapter } = createAdapter({ client });
    const handler = jest.fn().mockResolvedValue(undefined);

    await adapter.start(handler);
    const liveHandler = client.watchHandlers.get('trusted');

    await liveHandler?.({
      kind: 'message',
      message: { id: 99, message: 'same', date: 1_700_000_001 },
    });
    await liveHandler?.({
      kind: 'message',
      message: { id: 99, message: 'same', date: 1_700_000_001 },
    });

    expect(handler).toHaveBeenCalledTimes(2);
    expect(handler).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ externalMessageId: '99' }),
    );
    expect(handler).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ externalMessageId: '99' }),
    );
  });

  it('delivers deleted message ids as deleted incoming messages', async () => {
    const client = new StubTelegramClient();
    client.fetchMessages.mockResolvedValue([]);
    const { adapter } = createAdapter({ client });
    const handler = jest.fn().mockResolvedValue(undefined);

    await adapter.start(handler);
    await client.watchHandlers.get('trusted')?.({
      kind: 'deleted',
      messageIds: ['88', '89'],
    });

    expect(handler).toHaveBeenCalledTimes(2);
    expect(handler).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        externalMessageId: '88',
        deleted: true,
      }),
    );
  });

  it('disconnects and removes live watchers on stop', async () => {
    const client = new StubTelegramClient();
    client.fetchMessages.mockResolvedValue([]);
    const { adapter } = createAdapter({ client });

    await adapter.start(jest.fn());
    expect(client.watchHandlers.size).toBe(1);

    await adapter.stop();

    expect(client.watchHandlers.size).toBe(0);
    expect(client.disconnect).toHaveBeenCalledTimes(1);
  });

  it('retries connect from 1s instead of giving up after three 1ms probes', async () => {
    jest.useFakeTimers();
    const client = new StubTelegramClient();
    let attempts = 0;
    client.connect = jest.fn(async () => {
      attempts += 1;
      if (attempts < 3) {
        throw new Error('connect EHOSTUNREACH 149.154.167.51:443');
      }
    });
    client.fetchMessages.mockResolvedValue([]);
    const { adapter } = createAdapter({ client });
    const started = adapter.start(jest.fn());
    try {
      await jest.advanceTimersByTimeAsync(0);
      expect(attempts).toBe(1);

      await jest.advanceTimersByTimeAsync(999);
      expect(attempts).toBe(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(attempts).toBe(2);

      await jest.advanceTimersByTimeAsync(2_000);
      expect(attempts).toBe(3);

      await started;
      expect(client.watchMessages).toHaveBeenCalled();
    } finally {
      await adapter.stop();
      await started.catch(() => undefined);
      jest.useRealTimers();
    }
  });

  it('delivers backfill concurrently and does not persist cursor per message', async () => {
    const client = new StubTelegramClient();
    client.fetchMessages.mockResolvedValue([
      { id: 101, message: 'one', date: RECENT },
      { id: 102, message: 'two', date: RECENT + 1 },
      { id: 103, message: 'three', date: RECENT + 2 },
    ]);
    const { adapter, rememberCursor } = createAdapter({
      client,
      sources: [source({ lastExternalMessageId: '100' })],
    });
    let inFlight = 0;
    let maxInFlight = 0;
    const release: Array<() => void> = [];
    let run!: Promise<void>;
    const started = new Promise<void>((resolve) => {
      const handler = jest.fn(async (incoming: { persistCursor?: boolean }) => {
        expect(incoming.persistCursor).toBe(false);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        if (maxInFlight === 3) {
          resolve();
        }
        await new Promise<void>((done) => {
          release.push(() => {
            inFlight -= 1;
            done();
          });
        });
      });
      run = adapter.start(handler);
    });

    await started;
    expect(maxInFlight).toBe(3);
    for (const done of release) {
      done();
    }
    await run;
    expect(rememberCursor).toHaveBeenCalledWith('source-id', '103');
  });

  it('skips an unreadable channel at startup and monitors the others', async () => {
    const client = new StubTelegramClient();
    client.fetchMessages.mockImplementation(async (channel) => {
      if (channel === 'broken') {
        throw new Error('USERNAME_NOT_OCCUPIED');
      }
      return [];
    });
    const { adapter } = createAdapter({
      client,
      sources: [
        source({ id: 'broken-id', externalId: 'broken' }),
        source({ id: 'good-id', externalId: 'good' }),
      ],
    });

    await adapter.start(jest.fn());

    expect([...client.watchHandlers.keys()]).toEqual(['good']);
  });
});

describe('TelegramSourceAdapter ordering and status', () => {
  it('subscribes before backfilling and delivers live messages of the backfill time after it', async () => {
    const client = new StubTelegramClient();
    const handler = jest.fn().mockResolvedValue(undefined);
    client.fetchMessages.mockImplementation(async (channel) => {
      expect(client.watchHandlers.has(channel)).toBe(true);
      await client.watchHandlers.get(channel)?.({
        kind: 'message',
        message: { id: 500, message: 'live during backfill', date: RECENT },
      });
      expect(handler).not.toHaveBeenCalled();
      return [{ id: 499, message: 'missed while offline', date: RECENT }];
    });
    const { adapter, rememberCursor } = createAdapter({
      client,
      sources: [source({ lastExternalMessageId: '498' })],
    });

    await adapter.start(handler);

    expect(handler).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ externalMessageId: '499' }),
    );
    expect(handler).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ externalMessageId: '500' }),
    );
    expect(handler).toHaveBeenCalledTimes(2);
    const [, second] = handler.mock.calls as Array<
      [{ persistCursor?: boolean }]
    >;
    expect(second[0].persistCursor).toBeUndefined();
    expect(rememberCursor).toHaveBeenCalledWith('source-id', '499');
    expect(adapter.status()).toEqual({ state: 'running', detail: null });
  });

  it('skips a buffered live message the backfill already delivered', async () => {
    const client = new StubTelegramClient();
    const handler = jest.fn().mockResolvedValue(undefined);
    const message = { id: 499, message: 'seen by both paths', date: RECENT };
    client.fetchMessages.mockImplementation(async (channel) => {
      await client.watchHandlers.get(channel)?.({ kind: 'message', message });
      return [message];
    });
    const { adapter } = createAdapter({
      client,
      sources: [source({ lastExternalMessageId: '498' })],
    });

    await adapter.start(handler);

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({ externalMessageId: '499' }),
    );
  });

  it('keeps the cursor at the backfill hole when a backfill delivery failed', async () => {
    const client = new StubTelegramClient();
    const handler = jest.fn(async (incoming: { externalMessageId: string }) => {
      if (incoming.externalMessageId === '500') {
        throw new Error('pipeline down');
      }
    });
    client.fetchMessages.mockImplementation(async (channel) => {
      await client.watchHandlers.get(channel)?.({
        kind: 'message',
        message: { id: 502, message: 'live during backfill', date: RECENT },
      });
      return [
        { id: 499, message: 'first', date: RECENT },
        { id: 500, message: 'fails', date: RECENT },
      ];
    });
    const { adapter, rememberCursor } = createAdapter({
      client,
      batchMaxSize: 1,
      sources: [source({ lastExternalMessageId: '498' })],
    });

    await adapter.start(handler);
    await client.watchHandlers.get('trusted')?.({
      kind: 'message',
      message: { id: 503, message: 'live after backfill', date: RECENT },
    });

    expect(rememberCursor).toHaveBeenCalledTimes(1);
    expect(rememberCursor).toHaveBeenCalledWith('source-id', '499');
    const live = handler.mock.calls
      .map(([incoming]) => incoming)
      .filter((incoming) => Number(incoming.externalMessageId) > 500);
    expect(live.map((incoming) => incoming.externalMessageId)).toEqual([
      '502',
      '503',
    ]);
    expect(
      live.every(
        (incoming) =>
          (incoming as { persistCursor?: boolean }).persistCursor === false,
      ),
    ).toBe(true);
  });

  it('reports disabled, stopped and a broken connection', async () => {
    expect(createAdapter({ enabled: false }).adapter.status()).toEqual({
      state: 'disabled',
      detail: null,
    });
    const client = new StubTelegramClient();
    client.fetchMessages.mockResolvedValue([]);
    const { adapter } = createAdapter({ client });
    expect(adapter.status().state).toBe('stopped');

    await adapter.start(jest.fn());
    client.state = 'disconnected';
    expect(adapter.status()).toEqual({
      state: 'running',
      detail: 'Telegram reconnecting',
    });
    client.state = 'broken';
    expect(adapter.status()).toEqual({
      state: 'failed',
      detail: 'Telegram connection broken',
    });

    await adapter.stop();
    expect(adapter.status().state).toBe('stopped');
  });

  it('reports failed when the session is not authorized', async () => {
    const client = new StubTelegramClient();
    client.authorized = false;
    const { adapter } = createAdapter({ client });

    await adapter.start(jest.fn());

    expect(adapter.status()).toEqual({
      state: 'failed',
      detail: 'TELEGRAM_SESSION is not authorized',
    });
  });

  it('reports failed after the connect retry window runs out', async () => {
    jest.useFakeTimers();
    const client = new StubTelegramClient();
    client.connect = jest.fn(async () => {
      throw new Error('connect ETIMEDOUT');
    });
    const { adapter } = createAdapter({ client });
    const started = adapter.start(jest.fn());
    try {
      await jest.advanceTimersByTimeAsync(TELEGRAM_RETRY_WINDOW_MS + 1_000);
      await started;
      expect(adapter.status()).toEqual({
        state: 'failed',
        detail: 'could not connect to Telegram within the retry window',
      });
      expect(client.watchMessages).not.toHaveBeenCalled();
    } finally {
      await adapter.stop();
      jest.useRealTimers();
    }
  });
});
