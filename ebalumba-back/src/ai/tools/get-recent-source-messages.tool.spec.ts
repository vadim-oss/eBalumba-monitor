import type { Repository } from 'typeorm';
import type { RawMessage } from '../../ingestion/entities/raw-message.entity';
import {
  GetRecentSourceMessagesInput,
  GetRecentSourceMessagesTool,
  RECENT_MESSAGE_MAX_CHARS,
} from './get-recent-source-messages.tool';

const CONTEXT = {
  rawMessageId: 'raw-current',
  sourceId: 'source-1',
  publishedAt: new Date('2026-10-01T12:00:00Z'),
};

interface FindCall {
  where: {
    sourceId: string;
    id: { value: string };
    publishedAt: { type: string; value: Date };
  };
  order: unknown;
  take: number;
}

function toolReturning(rows: Partial<RawMessage>[]) {
  const find = jest.fn(async (options: FindCall) => {
    void options;
    return rows;
  });
  const tool = new GetRecentSourceMessagesTool({
    find,
  } as unknown as Repository<RawMessage>);
  return { tool, find };
}

describe('GetRecentSourceMessagesTool', () => {
  it('reads earlier messages of the context source, newest first', async () => {
    const { tool, find } = toolReturning([
      {
        id: 'raw-0',
        text: 'Smoke over Westmoor ridge',
        publishedAt: new Date('2026-10-01T10:00:00Z'),
      },
    ]);

    await expect(tool.execute({}, CONTEXT)).resolves.toEqual([
      {
        text: 'Smoke over Westmoor ridge',
        publishedAt: '2026-10-01T10:00:00.000Z',
      },
    ]);
    const [call] = find.mock.calls[0];
    expect(call.where.sourceId).toBe('source-1');
    expect(call.where.id.value).toBe('raw-current');
    expect(call.where.publishedAt).toMatchObject({
      type: 'lessThan',
      value: CONTEXT.publishedAt,
    });
    expect(call.order).toEqual({ publishedAt: 'DESC' });
    expect(call.take).toBe(5);
  });

  it('cuts long texts', async () => {
    const { tool } = toolReturning([
      {
        text: 'x'.repeat(1000),
        publishedAt: new Date('2026-10-01T10:00:00Z'),
      },
    ]);
    const [message] = await tool.execute({ limit: 1 }, CONTEXT);
    expect(message.text).toHaveLength(RECENT_MESSAGE_MAX_CHARS);
  });

  it('limits the page size in its schema', () => {
    expect(GetRecentSourceMessagesInput.safeParse({ limit: 50 }).success).toBe(
      false,
    );
  });

  it('takes the source from the run context, not from the model', async () => {
    const { tool, find } = toolReturning([]);
    const langchainTool = tool.asTool(CONTEXT);
    expect(langchainTool.name).toBe('get_recent_source_messages');
    await langchainTool.invoke({ limit: 2, sourceId: 'other' });
    const [call] = find.mock.calls[0];
    expect(call.where.sourceId).toBe('source-1');
    expect(call.take).toBe(2);
  });
});
