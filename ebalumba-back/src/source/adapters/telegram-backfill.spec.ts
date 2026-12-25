import { TEST_TRACE } from '../../ai/testing/trace-capture';
import {
  collectTelegramBackfill,
  deliverTelegramBackfillMessages,
  sequentialCursorAfterChunk,
} from './telegram-backfill';
import { TelegramMessageLike } from './telegram.types';
import { LlmBatchCoordinator } from '../../ai/batch/llm-batch.coordinator';
import { ChatPromptTemplate } from '@langchain/core/prompts';
import { z } from 'zod';

function message(
  id: number,
  date = new Date('2026-09-06T12:00:00.000Z'),
): TelegramMessageLike {
  return { id, message: `m-${id}`, date };
}

describe('collectTelegramBackfill', () => {
  it('pages oldest-to-newest after a saved cursor', async () => {
    const fetchMessages = jest
      .fn()
      .mockResolvedValueOnce([message(101), message(102)])
      .mockResolvedValueOnce([message(103)]);

    const result = await collectTelegramBackfill({ fetchMessages }, 'trusted', {
      afterMessageId: 100,
      since: new Date('2026-09-06T11:00:00.000Z'),
      pageSize: 2,
    });

    expect(fetchMessages).toHaveBeenNthCalledWith(
      1,
      'trusted',
      expect.objectContaining({ afterMessageId: 100, limit: 2 }),
    );
    expect(fetchMessages).toHaveBeenNthCalledWith(
      2,
      'trusted',
      expect.objectContaining({ afterMessageId: 102, limit: 2 }),
    );
    expect(result.messages.map((item) => item.id)).toEqual([101, 102, 103]);
    expect(result.truncated).toBe(false);
  });

  it('drops messages older than the age window after a saved cursor but keeps paging', async () => {
    const since = new Date('2026-09-06T11:30:00.000Z');
    const fetchMessages = jest
      .fn()
      .mockResolvedValueOnce([
        message(101, new Date('2026-09-06T10:00:00.000Z')),
        message(102, new Date('2026-09-06T11:00:00.000Z')),
      ])
      .mockResolvedValueOnce([
        message(103, new Date('2026-09-06T11:30:00.000Z')),
        message(104, new Date('2026-09-06T11:45:00.000Z')),
      ])
      .mockResolvedValueOnce([
        message(105, new Date('2026-09-06T12:00:00.000Z')),
      ]);

    const result = await collectTelegramBackfill({ fetchMessages }, 'trusted', {
      afterMessageId: 100,
      since,
      pageSize: 2,
    });

    expect(fetchMessages).toHaveBeenCalledTimes(3);
    expect(fetchMessages).toHaveBeenNthCalledWith(
      2,
      'trusted',
      expect.objectContaining({ afterMessageId: 102, since }),
    );
    expect(result.messages.map((item) => item.id)).toEqual([103, 104, 105]);
    expect(result.truncated).toBe(false);
  });

  it('pages the recent window when there is no cursor', async () => {
    const since = new Date('2026-09-06T11:30:00.000Z');
    const fetchMessages = jest
      .fn()
      .mockResolvedValueOnce([
        message(220, new Date('2026-09-06T12:00:00.000Z')),
        message(210, new Date('2026-09-06T11:50:00.000Z')),
      ])
      .mockResolvedValueOnce([
        message(200, new Date('2026-09-06T11:40:00.000Z')),
      ]);

    const result = await collectTelegramBackfill({ fetchMessages }, 'trusted', {
      afterMessageId: null,
      since,
      pageSize: 2,
    });

    expect(fetchMessages).toHaveBeenNthCalledWith(
      2,
      'trusted',
      expect.objectContaining({ afterMessageId: null, offsetId: 210 }),
    );
    expect(result.messages.map((item) => item.id)).toEqual([200, 210, 220]);
  });
});

describe('sequentialCursorAfterChunk', () => {
  it('stops before the first failed delivery', () => {
    expect(
      sequentialCursorAfterChunk([
        { externalMessageId: '101', status: 'ok' },
        { externalMessageId: '102', status: 'failed' },
        { externalMessageId: '103', status: 'ok' },
      ]),
    ).toBe('101');
  });

  it('treats skipped messages as gaps', () => {
    expect(
      sequentialCursorAfterChunk([
        { externalMessageId: '101', status: 'ok' },
        { externalMessageId: '102', status: 'skipped' },
        { externalMessageId: '103', status: 'ok' },
      ]),
    ).toBe('103');
  });

  it('returns null when the first usable message failed', () => {
    expect(
      sequentialCursorAfterChunk([
        { externalMessageId: '101', status: 'failed' },
        { externalMessageId: '102', status: 'ok' },
      ]),
    ).toBeNull();
  });
});

describe('deliverTelegramBackfillMessages', () => {
  afterEach(() => {
    jest.useRealTimers();
  });
  it('starts chunk deliveries concurrently', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const release: Array<() => void> = [];
    let pending!: Promise<{ delivered: number }>;
    const started = new Promise<void>((resolve) => {
      pending = deliverTelegramBackfillMessages({
        messages: [message(101), message(102), message(103)],
        chunkSize: 25,
        deliver: async (item) => {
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
          return { externalMessageId: String(item.id), status: 'ok' };
        },
        rememberCursor: async () => undefined,
      });
    });
    await started;
    expect(maxInFlight).toBe(3);
    for (const done of release) {
      done();
    }
    await pending;
  });

  it('does not let a failed message cancel the rest of the chunk', async () => {
    const delivered: number[] = [];
    await deliverTelegramBackfillMessages({
      messages: [message(101), message(102), message(103)],
      chunkSize: 25,
      deliver: async (item) => {
        const id = Number(item.id);
        delivered.push(id);
        return {
          externalMessageId: String(id),
          status: id === 102 ? 'failed' : 'ok',
        };
      },
      rememberCursor: async () => undefined,
    });
    expect(delivered.sort()).toEqual([101, 102, 103]);
  });

  it('commits the sequential cursor rather than the last completed promise', async () => {
    const rememberCursor = jest.fn(async (_cursor: string) => undefined);
    await deliverTelegramBackfillMessages({
      messages: [message(101), message(102), message(103)],
      chunkSize: 25,
      deliver: async (item) => {
        const id = Number(item.id);
        if (id === 101) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return {
          externalMessageId: String(id),
          status: id === 102 ? 'failed' : 'ok',
        };
      },
      rememberCursor,
    });
    expect(rememberCursor).toHaveBeenCalledTimes(1);
    expect(rememberCursor).toHaveBeenCalledWith('101');
  });

  it('stops later chunks when message 2 fails in the first of 30', async () => {
    const started: number[] = [];
    const rememberCursor = jest.fn(async (_cursor: string) => undefined);
    await deliverTelegramBackfillMessages({
      messages: Array.from({ length: 30 }, (_, index) => message(index + 1)),
      chunkSize: 25,
      deliver: async (item) => {
        const id = Number(item.id);
        started.push(id);
        return {
          externalMessageId: String(id),
          status: id === 2 ? 'failed' : 'ok',
        };
      },
      rememberCursor,
    });
    expect(started.sort((left, right) => left - right)).toEqual(
      Array.from({ length: 25 }, (_, index) => index + 1),
    );
    expect(started).not.toEqual(expect.arrayContaining([26, 27, 28, 29, 30]));
    expect(rememberCursor).toHaveBeenCalledTimes(1);
    expect(rememberCursor).toHaveBeenCalledWith('1');
  });

  it('keeps the first chunk cursor and stops after a failure in the second chunk', async () => {
    const started: number[] = [];
    const rememberCursor = jest.fn(async (_cursor: string) => undefined);
    const result = await deliverTelegramBackfillMessages({
      messages: Array.from({ length: 60 }, (_, index) => message(index + 1)),
      chunkSize: 25,
      deliver: async (item) => {
        const id = Number(item.id);
        started.push(id);
        return {
          externalMessageId: String(id),
          status: id === 27 ? 'failed' : 'ok',
        };
      },
      rememberCursor,
    });
    expect(started.sort((left, right) => left - right)).toEqual(
      Array.from({ length: 50 }, (_, index) => index + 1),
    );
    expect(Math.max(...started)).toBe(50);
    expect(result).toEqual({ delivered: 49, complete: false });
    expect(rememberCursor.mock.calls.map((call) => call[0])).toEqual([
      '25',
      '26',
    ]);
  });

  it('processes every chunk and saves the last cursor when nothing fails', async () => {
    const started: number[] = [];
    const rememberCursor = jest.fn(async (_cursor: string) => undefined);
    const result = await deliverTelegramBackfillMessages({
      messages: Array.from({ length: 30 }, (_, index) => message(index + 1)),
      chunkSize: 25,
      deliver: async (item) => {
        const id = Number(item.id);
        started.push(id);
        return { externalMessageId: String(id), status: 'ok' };
      },
      rememberCursor,
    });
    expect(started.sort((left, right) => left - right)).toEqual(
      Array.from({ length: 30 }, (_, index) => index + 1),
    );
    expect(rememberCursor.mock.calls.map((call) => call[0])).toEqual([
      '25',
      '30',
    ]);
    expect(result).toEqual({ delivered: 30, complete: true });
  });

  it('lets skipped messages through the cursor and stops only on failed', async () => {
    const rememberCursor = jest.fn(async (_cursor: string) => undefined);
    await deliverTelegramBackfillMessages({
      messages: [message(1), message(2), message(3), message(4), message(5)],
      chunkSize: 3,
      deliver: async (item) => {
        const id = Number(item.id);
        const status =
          id === 1 || id === 3 ? 'skipped' : id === 4 ? 'failed' : 'ok';
        return { externalMessageId: String(id), status };
      },
      rememberCursor,
    });
    expect(rememberCursor.mock.calls.map((call) => call[0])).toEqual(['2']);
  });

  it('combines same-prompt LLM calls from concurrent backfill deliveries', async () => {
    jest.useFakeTimers();
    const invoke = jest.fn(
      async (params: {
        input: {
          items?: Array<{ requestId: string; payload: { text: string } }>;
        };
      }) => ({
        data: {
          results: (params.input.items ?? []).map((item) => ({
            requestId: item.requestId,
            result: { value: item.payload.text },
          })),
        },
        thinkingSummary: null,
        usage: null,
        finishReason: 'STOP',
        rawMessage: null,
        cacheHit: false,
        llmCallId: 'call-1',
      }),
    );
    const coordinator = new LlmBatchCoordinator(
      {
        invoke,
        tryCache: jest.fn(async () => null),
        writeItemCache: jest.fn(async () => undefined),
      } as never,
      {
        ai: {
          llmBatchWindowMs: () => 5000,
          llmBatchMaxSize: () => 25,
          model: () => 'gemini-test',
          includeEvidenceInResponse: () => true,
        },
      } as never,
      {
        canCall: () => true,
        acquire: async () => undefined,
        record: jest.fn(),
      } as never,
      { getPrimary: () => ({ name: 'gemini', model: 'gemini-test' }) } as never,
    );
    const pending = deliverTelegramBackfillMessages({
      messages: [message(101), message(102)],
      chunkSize: 25,
      deliver: async (item) => {
        await coordinator.invoke({
          trace: TEST_TRACE,
          prompt: {
            id: 'claim-linking',
            version: 1,
            schemaVersion: '1',
            systemPrompt: 'test',
            template: ChatPromptTemplate.fromMessages([
              ['system', 'test'],
              ['human', '{humanJson}'],
            ]),
            responseSchema: z.object({ value: z.string() }),
          },
          input: { text: `m-${Number(item.id)}` },
          normalizedText: `m-${Number(item.id)}`,
        });
        return { externalMessageId: String(item.id), status: 'ok' };
      },
      rememberCursor: async (cursor) => {
        expect(Number(cursor)).toBeGreaterThanOrEqual(101);
      },
    });
    await jest.advanceTimersByTimeAsync(5000);
    await pending;
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0][0].input.items).toHaveLength(2);
    jest.useRealTimers();
  });
});
