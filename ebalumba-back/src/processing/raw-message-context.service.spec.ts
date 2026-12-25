import { getMetadataArgsStorage } from 'typeorm';
import { ProcessingStatus } from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import {
  LOAD_REPLY_CONTEXT_CHAIN_SQL,
  RawMessageContextService,
} from './raw-message-context.service';
import { type ReplyChainSqlRow } from './reply-context-chain';

function replyConfig(
  overrides: { maxDepth?: number; maxChars?: number } = {},
): AppConfig {
  return {
    processing: {
      replyContextMaxDepth: () => overrides.maxDepth ?? 12,
      replyContextMaxChars: () => overrides.maxChars ?? 12_000,
    },
  } as unknown as AppConfig;
}

function raw(overrides: Partial<RawMessage>): RawMessage {
  return {
    id: 'child-id',
    sourceId: 'source-1',
    externalMessageId: 'ctx-002',
    replyToExternalMessageId: 'ctx-001',
    text: 'Changed course to Bayside',
    publishedAt: new Date('2026-09-15T10:01:00.000Z'),
    processingStatus: ProcessingStatus.PENDING,
    ...overrides,
  } as RawMessage;
}

function sqlRow(overrides: Partial<ReplyChainSqlRow>): ReplyChainSqlRow {
  return {
    id: 'parent-id',
    externalMessageId: 'ctx-001',
    replyToExternalMessageId: null,
    text: 'Tornado heading to Port Aldin',
    publishedAt: new Date('2026-09-15T10:00:00.000Z'),
    processingStatus: 'PROCESSED',
    textHash: null,
    depth: 1,
    seedStop: null,
    nextStop: 'ROOT',
    visited: ['parent-id'],
    ...overrides,
  };
}

describe('RawMessageContextService', () => {
  it('has a unique (sourceId, externalMessageId) index', () => {
    const indices = getMetadataArgsStorage().indices.filter(
      (index) => index.target === RawMessage,
    );
    expect(
      indices.some(
        (index) =>
          index.unique === true &&
          Array.isArray(index.columns) &&
          index.columns[0] === 'sourceId' &&
          index.columns[1] === 'externalMessageId',
      ),
    ).toBe(true);
  });

  it('loads a reply chain with one SQL recursive query', async () => {
    const query = jest.fn(async (_sql: string, _params?: unknown[]) => [
      sqlRow({
        id: 'b',
        externalMessageId: 'ctx-b',
        replyToExternalMessageId: 'ctx-a',
        text: 'Changed course to Bayside',
        depth: 1,
        nextStop: 'CONTINUE',
      }),
      sqlRow({
        id: 'a',
        externalMessageId: 'ctx-a',
        replyToExternalMessageId: null,
        text: 'Tornado heading to Port Aldin',
        depth: 2,
        nextStop: 'ROOT',
      }),
    ]);
    const service = new RawMessageContextService(
      { query } as never,
      replyConfig(),
    );
    const lookup = await service.loadReplyContextChain(raw({}));
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(LOAD_REPLY_CONTEXT_CHAIN_SQL, [
      'source-1',
      'ctx-001',
      12,
    ]);
    expect(lookup.chain.map((item) => item.rawMessageId)).toEqual(['b', 'a']);
    expect(lookup.loadedMessages).toBe(2);
    expect(lookup.stopReason).toBe('ROOT');
  });

  it('loads the current parent text after a frozen semantic edit', async () => {
    const query = jest.fn(async () => [
      sqlRow({
        id: 'a',
        externalMessageId: 'ctx-001',
        replyToExternalMessageId: null,
        text: 'Tornado changed course to Bayside',
        depth: 1,
        nextStop: 'ROOT',
      }),
    ]);
    const service = new RawMessageContextService(
      { query } as never,
      replyConfig(),
    );
    const lookup = await service.loadReplyContextChain(
      raw({
        id: 'child-c',
        externalMessageId: 'ctx-003',
        replyToExternalMessageId: 'ctx-001',
      }),
    );
    expect(lookup.chain.map((item) => item.text)).toEqual([
      'Tornado changed course to Bayside',
    ]);
  });

  it('keeps the found parent when a later ancestor is missing', async () => {
    const query = jest.fn(async () => [
      sqlRow({
        id: 'b',
        externalMessageId: 'ctx-b',
        replyToExternalMessageId: 'ctx-a',
        text: 'Changed course to Bayside',
        depth: 1,
        nextStop: 'MISSING',
      }),
    ]);
    const service = new RawMessageContextService(
      { query } as never,
      replyConfig(),
    );
    const lookup = await service.loadReplyContextChain(raw({}));
    expect(lookup.status).toBe('resolved');
    expect(lookup.missingAncestor).toBe(true);
    expect(lookup.stopReason).toBe('MISSING');
    expect(lookup.chain.map((item) => item.rawMessageId)).toEqual(['b']);
  });

  it('does not follow a parent from another sourceId', async () => {
    const query = jest.fn(async () => [
      sqlRow({
        id: null,
        seedStop: 'MISSING',
        nextStop: 'MISSING',
        text: null,
      }),
    ]);
    const service = new RawMessageContextService(
      { query } as never,
      replyConfig(),
    );
    const lookup = await service.loadReplyContextChain(
      raw({ sourceId: 'source-a' }),
    );
    expect(query).toHaveBeenCalledWith(LOAD_REPLY_CONTEXT_CHAIN_SQL, [
      'source-a',
      'ctx-001',
      12,
    ]);
    expect(lookup.status).toBe('missing');
    expect(lookup.chain).toEqual([]);
  });
});
