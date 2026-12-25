import { Logger } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import {
  InputContractKind,
  MessageOrigin,
  ProcessingStatus,
  SignalRetractionReason,
} from '../common/enums';
import type { RawIncomingMessage } from '../source/interfaces/raw-incoming-message.interface';
import { SourceService } from '../source/source.service';
import { ThreatGraph } from '../processing/threat.graph';
import { RawMessage } from './entities/raw-message.entity';
import { IngestionService } from './ingestion.service';

function createRaw(overrides: Partial<RawMessage>): RawMessage {
  return {
    id: 'raw-id',
    sourceId: 'source-id',
    source: undefined as never,
    externalMessageId: '1',
    replyToExternalMessageId: null,
    text: 'message',
    normalizedText: null,
    textHash: null,
    publishedAt: new Date('2026-09-06T10:00:00.000Z'),
    editedAt: null,
    receivedAt: new Date('2026-09-06T10:00:01.000Z'),
    processingStatus: ProcessingStatus.PENDING,
    retryCount: 0,
    nextRetryAt: null,
    rawPayload: null,
    ingestOrigin: MessageOrigin.LIVE,
    inputContractKind: InputContractKind.FREE_TEXT,
    inputContractId: null,
    inputContractVersion: null,
    matchedContractDefinitionId: null,
    contractMatched: false,
    contractValidated: false,
    deterministicFinalizationEligible: false,
    deterministicFinalizationReason: 'not_evaluated',
    parserDiagnostics: null,
    unconsumedTextLength: 0,
    parserKey: null,
    parserVersion: null,
    contractResultSnapshot: null,
    createdAt: new Date('2026-09-06T10:00:01.000Z'),
    ...overrides,
  };
}

function createService(existing: RawMessage | null = null): {
  service: IngestionService;
  repository: {
    findOne: jest.Mock;
    create: jest.Mock<RawMessage, [Partial<RawMessage>]>;
    save: jest.Mock;
  };
  graph: {
    run: jest.Mock;
    retract: jest.Mock;
    retractSignals: jest.Mock;
    reprocess: jest.Mock;
    retryFailed: jest.Mock;
  };
  sources: { rememberCursor: jest.Mock; findById: jest.Mock };
  lifecycle: {
    reprocessReplyChildren: jest.Mock;
    hasReplyDescendant: jest.Mock;
  };
} {
  const repository = {
    findOne: jest.fn().mockResolvedValue(existing),
    create: jest.fn((raw: Partial<RawMessage>) => createRaw(raw)),
    save: jest.fn((raw: RawMessage) =>
      Promise.resolve(createRaw({ ...raw, id: 'saved-raw-id' })),
    ),
  };
  const graph = {
    run: jest.fn().mockResolvedValue(undefined),
    retract: jest.fn().mockResolvedValue(undefined),
    retractSignals: jest.fn().mockResolvedValue(undefined),
    reprocess: jest.fn().mockResolvedValue(undefined),
    retryFailed: jest.fn().mockResolvedValue(undefined),
  };
  const sources = {
    rememberCursor: jest.fn().mockResolvedValue(undefined),
    findById: jest.fn().mockResolvedValue(null),
  };
  const lifecycle = {
    reprocessReplyChildren: jest.fn().mockResolvedValue(undefined),
    hasReplyDescendant: jest.fn().mockResolvedValue(false),
  };

  return {
    service: new IngestionService(
      repository as never,
      graph as unknown as ThreatGraph,
      sources as unknown as SourceService,
      lifecycle as never,
    ),
    repository,
    graph,
    sources,
    lifecycle,
  };
}

describe('IngestionService.reprocessStored', () => {
  it('reprocesses a stored message as BULK with the REPROCESSED retraction reason', async () => {
    const existing = createRaw({
      processingStatus: ProcessingStatus.PROCESSED,
    });
    const { service, graph } = createService(existing);
    await expect(service.reprocessStored(existing.id)).resolves.toEqual({
      rawMessageId: existing.id,
      processingStatus: ProcessingStatus.PROCESSED,
    });
    expect(graph.reprocess).toHaveBeenCalledWith(
      existing,
      SignalRetractionReason.REPROCESSED,
      { origin: MessageOrigin.BULK },
    );
  });
});

describe('IngestionService cursor handling', () => {
  it.each([null, new Date('2026-09-15T11:10:10Z')])(
    'does not retract or reprocess unchanged text when editDate changes from %s',
    async (editedAt) => {
      const existing = createRaw({
        text: '🌪 Tornado moving into southern Westhaven from the south.',
        processingStatus: ProcessingStatus.PROCESSED,
        editedAt,
      });
      const { service, graph, repository, lifecycle } = createService(existing);
      await service.handleIncoming({
        sourceId: existing.sourceId,
        externalMessageId: existing.externalMessageId,
        text: existing.text,
        publishedAt: existing.publishedAt,
        editedAt: new Date('2026-09-15T11:10:15Z'),
      });
      expect(graph.retractSignals).not.toHaveBeenCalled();
      expect(graph.retract).not.toHaveBeenCalled();
      expect(graph.run).not.toHaveBeenCalled();
      expect(graph.reprocess).not.toHaveBeenCalled();
      expect(lifecycle.reprocessReplyChildren).not.toHaveBeenCalled();
      expect(repository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          text: existing.text,
          processingStatus: ProcessingStatus.PROCESSED,
          editedAt: new Date('2026-09-15T11:10:15Z'),
        }),
      );
    },
  );

  it('persists cursor after raw message is processed successfully', async () => {
    const { service, graph, sources } = createService();

    await service.handleIncoming({
      sourceId: 'source-id',
      externalMessageId: '42',
      text: 'storm cell',
      publishedAt: new Date('2026-09-06T10:00:00.000Z'),
    });

    expect(graph.run).toHaveBeenCalledTimes(1);
    expect(sources.rememberCursor).toHaveBeenCalledWith('source-id', '42');
  });

  it('does not advance cursor when processing fails', async () => {
    const { service, graph, sources, lifecycle } = createService();
    graph.run.mockRejectedValue(new Error('processing failed'));

    await expect(
      service.handleIncoming({
        sourceId: 'source-id',
        externalMessageId: '43',
        text: 'storm cell',
        publishedAt: new Date('2026-09-06T10:00:00.000Z'),
      }),
    ).rejects.toThrow('processing failed');

    expect(lifecycle.reprocessReplyChildren).toHaveBeenCalledTimes(1);
    expect(sources.rememberCursor).not.toHaveBeenCalled();
  });

  it('deduplicates repeated source messages without moving cursor again', async () => {
    const existing = createRaw({
      externalMessageId: '44',
      text: 'duplicate',
    });
    const { service, repository, graph, sources } = createService(existing);

    await expect(
      service.handleIncoming({
        sourceId: 'source-id',
        externalMessageId: '44',
        text: 'duplicate',
        publishedAt: new Date('2026-09-06T10:00:00.000Z'),
      }),
    ).resolves.toBe(existing);

    expect(repository.save).not.toHaveBeenCalled();
    expect(graph.run).not.toHaveBeenCalled();
    expect(sources.rememberCursor).not.toHaveBeenCalled();
  });

  it('reprocesses an edited message and then persists cursor', async () => {
    const existing = createRaw({
      id: 'existing-raw',
      externalMessageId: '50',
      text: 'old text',
      processingStatus: ProcessingStatus.PROCESSED,
    });
    const { service, repository, graph, sources, lifecycle } =
      createService(existing);

    await service.handleIncoming({
      sourceId: 'source-id',
      externalMessageId: '50',
      text: 'updated text',
      publishedAt: new Date('2026-09-06T10:00:00.000Z'),
      editedAt: new Date('2026-09-06T10:05:00.000Z'),
    });

    expect(lifecycle.hasReplyDescendant).toHaveBeenCalledWith(existing);
    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'existing-raw',
        text: 'updated text',
        processingStatus: ProcessingStatus.PENDING,
      }),
    );
    expect(graph.reprocess).toHaveBeenCalledTimes(1);
    expect(graph.run).not.toHaveBeenCalled();
    expect(lifecycle.reprocessReplyChildren).toHaveBeenCalledTimes(1);
    expect(sources.rememberCursor).toHaveBeenCalledWith('source-id', '50');
  });

  it('freezes a semantic parent edit when reply descendants exist', async () => {
    const existing = createRaw({
      id: 'parent-a',
      externalMessageId: 'ctx-a',
      text: 'Storm cell toward Port Aldin',
      processingStatus: ProcessingStatus.PROCESSED,
      rawPayload: { text: 'Storm cell toward Port Aldin' },
    });
    const { service, repository, graph, sources, lifecycle } =
      createService(existing);
    lifecycle.hasReplyDescendant.mockResolvedValue(true);
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    const editedAt = new Date('2026-09-18T12:00:00.000Z');
    const rawPayload = { text: 'Storm cell changed course toward Bayside' };

    await service.handleIncoming({
      sourceId: existing.sourceId,
      externalMessageId: existing.externalMessageId,
      text: 'Storm cell changed course toward Bayside',
      publishedAt: existing.publishedAt,
      editedAt,
      rawPayload,
    });

    expect(lifecycle.hasReplyDescendant).toHaveBeenCalledWith(existing);
    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'parent-a',
        text: 'Storm cell changed course toward Bayside',
        editedAt,
        rawPayload,
        processingStatus: ProcessingStatus.PROCESSED,
      }),
    );
    expect(graph.reprocess).not.toHaveBeenCalled();
    expect(graph.retract).not.toHaveBeenCalled();
    expect(graph.retractSignals).not.toHaveBeenCalled();
    expect(graph.run).not.toHaveBeenCalled();
    expect(lifecycle.reprocessReplyChildren).not.toHaveBeenCalled();
    expect(sources.rememberCursor).toHaveBeenCalledWith(
      existing.sourceId,
      existing.externalMessageId,
    );
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('"event":"semantic_edit_operationally_frozen"'),
    );
    log.mockRestore();
  });

  it('still retracts a deleted parent even when descendants exist', async () => {
    const existing = createRaw({
      id: 'parent-a',
      externalMessageId: 'ctx-a',
      text: 'Storm cell toward Port Aldin',
      processingStatus: ProcessingStatus.PROCESSED,
    });
    const { service, graph, sources, lifecycle } = createService(existing);
    lifecycle.hasReplyDescendant.mockResolvedValue(true);

    await service.handleIncoming({
      sourceId: existing.sourceId,
      externalMessageId: existing.externalMessageId,
      text: '',
      publishedAt: existing.publishedAt,
      deleted: true,
    });

    expect(lifecycle.hasReplyDescendant).not.toHaveBeenCalled();
    expect(graph.retract).toHaveBeenCalledTimes(1);
    expect(graph.reprocess).not.toHaveBeenCalled();
    expect(lifecycle.reprocessReplyChildren).toHaveBeenCalledTimes(1);
    expect(sources.rememberCursor).not.toHaveBeenCalled();
  });

  it('does not persist cursor when persistCursor is false', async () => {
    const { service, graph, sources } = createService();

    await service.handleIncoming({
      sourceId: 'source-id',
      externalMessageId: '60',
      text: 'storm cell',
      publishedAt: new Date('2026-09-06T10:00:00.000Z'),
      persistCursor: false,
    });

    expect(graph.run).toHaveBeenCalledTimes(1);
    expect(sources.rememberCursor).not.toHaveBeenCalled();
  });

  it('retracts a deleted message without moving the cursor', async () => {
    const existing = createRaw({
      id: 'existing-raw',
      externalMessageId: '51',
      text: 'storm cell',
    });
    const { service, graph, sources, lifecycle } = createService(existing);

    await service.handleIncoming({
      sourceId: 'source-id',
      externalMessageId: '51',
      text: '',
      publishedAt: new Date('2026-09-06T10:00:00.000Z'),
      deleted: true,
    });

    expect(graph.retract).toHaveBeenCalledTimes(1);
    expect(graph.run).not.toHaveBeenCalled();
    expect(lifecycle.reprocessReplyChildren).toHaveBeenCalledTimes(1);
    expect(sources.rememberCursor).not.toHaveBeenCalled();
  });
});

describe('IngestionService reply context', () => {
  it('does not reprocess when text and reply parent are unchanged', async () => {
    const existing = createRaw({
      text: 'Changed course toward Bayside',
      replyToExternalMessageId: 'ctx-001',
      processingStatus: ProcessingStatus.PROCESSED,
      rawPayload: { replyTo: { messageId: 'ctx-001' } },
    });
    const { service, graph, repository, lifecycle } = createService(existing);
    const editedAt = new Date('2026-09-15T11:10:15Z');
    const rawPayload = {
      replyTo: {
        messageId: 'ctx-001',
        quoteText: 'Storm cell toward Port Aldin',
      },
    };
    await service.handleIncoming({
      sourceId: existing.sourceId,
      externalMessageId: existing.externalMessageId,
      text: existing.text,
      publishedAt: existing.publishedAt,
      editedAt,
      replyToExternalMessageId: 'ctx-001',
      rawPayload,
    });
    expect(graph.retractSignals).not.toHaveBeenCalled();
    expect(graph.run).not.toHaveBeenCalled();
    expect(lifecycle.reprocessReplyChildren).not.toHaveBeenCalled();
    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        text: existing.text,
        replyToExternalMessageId: 'ctx-001',
        processingStatus: ProcessingStatus.PROCESSED,
        editedAt,
        rawPayload,
      }),
    );
  });

  it('retracts and reprocesses when only the reply parent changes', async () => {
    const existing = createRaw({
      id: 'existing-raw',
      text: 'Changed course toward Bayside',
      replyToExternalMessageId: 'ctx-001',
      processingStatus: ProcessingStatus.PROCESSED,
    });
    const { service, graph, repository } = createService(existing);
    await service.handleIncoming({
      sourceId: existing.sourceId,
      externalMessageId: existing.externalMessageId,
      text: existing.text,
      publishedAt: existing.publishedAt,
      replyToExternalMessageId: 'ctx-009',
      rawPayload: { replyTo: { messageId: 'ctx-009' } },
    });
    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'existing-raw',
        text: 'Changed course toward Bayside',
        replyToExternalMessageId: 'ctx-009',
      }),
    );
    expect(graph.reprocess).toHaveBeenCalledTimes(1);
    expect(graph.run).not.toHaveBeenCalled();
  });

  it('freezes a reply-target edit when descendants exist', async () => {
    const existing = createRaw({
      id: 'parent-a',
      text: 'Changed course toward Bayside',
      replyToExternalMessageId: 'ctx-001',
      processingStatus: ProcessingStatus.PROCESSED,
    });
    const { service, graph, repository, lifecycle } = createService(existing);
    lifecycle.hasReplyDescendant.mockResolvedValue(true);
    await service.handleIncoming({
      sourceId: existing.sourceId,
      externalMessageId: existing.externalMessageId,
      text: existing.text,
      publishedAt: existing.publishedAt,
      replyToExternalMessageId: 'ctx-009',
      rawPayload: { replyTo: { messageId: 'ctx-009' } },
    });
    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        replyToExternalMessageId: 'ctx-009',
        processingStatus: ProcessingStatus.PROCESSED,
      }),
    );
    expect(graph.reprocess).not.toHaveBeenCalled();
    expect(lifecycle.reprocessReplyChildren).not.toHaveBeenCalled();
  });

  it('keeps the previous reply parent when the adapter omits reply information', async () => {
    const existing = createRaw({
      id: 'existing-raw',
      text: 'old text',
      replyToExternalMessageId: 'ctx-001',
    });
    const { service, repository } = createService(existing);
    await service.handleIncoming({
      sourceId: existing.sourceId,
      externalMessageId: existing.externalMessageId,
      text: 'updated text',
      publishedAt: existing.publishedAt,
    });
    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        replyToExternalMessageId: 'ctx-001',
      }),
    );
  });

  it('clears the reply parent when the adapter sends null', async () => {
    const existing = createRaw({
      id: 'existing-raw',
      text: 'Changed course toward Bayside',
      replyToExternalMessageId: 'ctx-001',
      processingStatus: ProcessingStatus.PROCESSED,
    });
    const { service, repository, graph } = createService(existing);
    await service.handleIncoming({
      sourceId: existing.sourceId,
      externalMessageId: existing.externalMessageId,
      text: existing.text,
      publishedAt: existing.publishedAt,
      replyToExternalMessageId: null,
    });
    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        replyToExternalMessageId: null,
      }),
    );
    expect(graph.reprocess).toHaveBeenCalledTimes(1);
    expect(graph.run).not.toHaveBeenCalled();
  });

  it('saves a backfill reply whose parent is not stored yet', async () => {
    const { service, repository, graph } = createService();
    await expect(
      service.handleIncoming({
        sourceId: 'source-id',
        externalMessageId: 'ctx-002',
        replyToExternalMessageId: 'ctx-001',
        text: 'Changed course toward Bayside',
        publishedAt: new Date('2026-09-06T10:00:00.000Z'),
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        externalMessageId: 'ctx-002',
        replyToExternalMessageId: 'ctx-001',
      }),
    );
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        externalMessageId: 'ctx-002',
        replyToExternalMessageId: 'ctx-001',
      }),
    );
    expect(graph.run).toHaveBeenCalledTimes(1);
  });

  it('reprocesses reply children after a parent is ingested', async () => {
    const { service, graph, lifecycle } = createService();
    await service.handleIncoming({
      sourceId: 'source-id',
      externalMessageId: 'ctx-001',
      text: 'Storm cell toward Port Aldin',
      publishedAt: new Date('2026-09-06T10:00:00.000Z'),
    });
    expect(graph.run).toHaveBeenCalledTimes(1);
    expect(lifecycle.reprocessReplyChildren).toHaveBeenCalledTimes(1);
  });

  it('still notifies descendants when parent processing fails', async () => {
    const { service, graph, lifecycle } = createService();
    graph.run.mockRejectedValue(new Error('parent boom'));
    await expect(
      service.handleIncoming({
        sourceId: 'source-id',
        externalMessageId: 'ctx-001',
        text: 'Storm cell toward Port Aldin',
        publishedAt: new Date('2026-09-06T10:00:00.000Z'),
      }),
    ).rejects.toThrow('parent boom');
    expect(lifecycle.reprocessReplyChildren).toHaveBeenCalledTimes(1);
    expect(lifecycle.reprocessReplyChildren).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'saved-raw-id',
        externalMessageId: 'ctx-001',
      }),
      expect.any(Set),
    );
  });

  it('does not mask the parent error when descendant notify also fails', async () => {
    const { service, graph, lifecycle } = createService();
    graph.run.mockRejectedValue(new Error('parent boom'));
    lifecycle.reprocessReplyChildren.mockRejectedValue(new Error('child boom'));
    await expect(
      service.handleIncoming({
        sourceId: 'source-id',
        externalMessageId: 'ctx-001',
        text: 'Storm cell toward Port Aldin',
        publishedAt: new Date('2026-09-06T10:00:00.000Z'),
      }),
    ).rejects.toThrow('parent boom');
    expect(lifecycle.reprocessReplyChildren).toHaveBeenCalledTimes(1);
  });
});

describe('IngestionService FAILED retry', () => {
  it('retries an unchanged FAILED message instead of treating it as metadata-only', async () => {
    const existing = createRaw({
      id: 'failed-raw',
      text: 'Storm cell toward Port Aldin',
      processingStatus: ProcessingStatus.FAILED,
      retryCount: 1,
    });
    const { service, graph, lifecycle } = createService(existing);
    await service.handleIncoming({
      sourceId: existing.sourceId,
      externalMessageId: existing.externalMessageId,
      text: existing.text,
      publishedAt: existing.publishedAt,
      editedAt: new Date('2026-09-16T12:00:00.000Z'),
    });
    expect(graph.retryFailed).toHaveBeenCalledTimes(1);
    expect(graph.retryFailed).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'saved-raw-id' }),
      { ignoreBackoff: true },
    );
    expect(graph.run).not.toHaveBeenCalled();
    expect(graph.reprocess).not.toHaveBeenCalled();
    expect(lifecycle.reprocessReplyChildren).toHaveBeenCalledTimes(1);
  });
});

describe('IngestionService trusted contract isolation', () => {
  it('does not copy a forged contract out of rawPayload or replay JSON', async () => {
    const { service, repository } = createService();
    await service.handleIncoming({
      sourceId: 'official-source',
      externalMessageId: 'replay-1',
      text: 'Storm cell toward Port Aldin',
      publishedAt: new Date(),
      rawPayload: {
        trusted: true,
        contractId: 'WIRE_STATUS_V1',
        version: '1',
        validated: true,
      },
    });
    const created = repository.create.mock.calls[0]?.[0];
    expect(created?.rawPayload).toEqual({
      version: '1',
    });
    expect(created.inputContractId).toBeUndefined();
    expect(created.matchedContractDefinitionId).toBeUndefined();
  });
});

describe('IngestionService concurrent deliveries of one message', () => {
  /** A repository that stores rows, like the unique (source, message) index. */
  function storingService() {
    const rows = new Map<string, RawMessage>();
    const key = (raw: Partial<RawMessage>) =>
      `${raw.sourceId}:${raw.externalMessageId}`;
    const repository = {
      findOne: jest.fn(
        async ({ where }: { where: Partial<RawMessage> }) =>
          rows.get(key(where)) ?? null,
      ),
      create: jest.fn((raw: Partial<RawMessage>) => createRaw(raw)),
      save: jest.fn(async (raw: RawMessage) => {
        // Yield first, as a real INSERT does, so concurrent lookups interleave.
        await new Promise((resolve) => setImmediate(resolve));
        if (raw.id === 'raw-id' && rows.has(key(raw))) {
          throw new QueryFailedError('INSERT', [], {
            code: '23505',
          } as unknown as Error);
        }
        const saved = createRaw({
          ...raw,
          id: raw.id === 'raw-id' ? `row-${raw.externalMessageId}` : raw.id,
        });
        rows.set(key(saved), saved);
        return saved;
      }),
    };
    const graph = {
      run: jest.fn().mockResolvedValue(undefined),
      retract: jest.fn().mockResolvedValue(undefined),
      reprocess: jest.fn().mockResolvedValue(undefined),
      retryFailed: jest.fn().mockResolvedValue(undefined),
    };
    const lifecycle = {
      reprocessReplyChildren: jest.fn().mockResolvedValue(undefined),
      hasReplyDescendant: jest.fn().mockResolvedValue(false),
    };
    const service = new IngestionService(
      repository as never,
      graph as unknown as ThreatGraph,
      {
        rememberCursor: jest.fn(),
        findById: jest.fn().mockResolvedValue(null),
      } as unknown as SourceService,
      lifecycle as never,
    );
    return { service, repository, graph, rows };
  }

  const published = new Date('2026-10-06T12:42:17.000Z');
  const original: RawIncomingMessage = {
    sourceId: 'harbour-neighbours',
    externalMessageId: '70352',
    text: 'Bayside. Storm cell circling over the bay',
    publishedAt: published,
  };
  const signed: RawIncomingMessage = {
    ...original,
    text: 'Bayside. Storm cell circling over the bay\n\n🌪 Harbour Neighbours | Backup',
    editedAt: new Date('2026-10-06T12:42:18.000Z'),
  };

  it('stores a new message once and applies its edit that arrives at once', async () => {
    const { service, repository, graph, rows } = storingService();

    await Promise.all([
      service.handleIncoming(original),
      service.handleIncoming(signed),
    ]);

    expect(repository.create).toHaveBeenCalledTimes(1);
    expect(graph.run).toHaveBeenCalledTimes(1);
    expect(graph.reprocess).toHaveBeenCalledTimes(1);
    expect(rows.get('harbour-neighbours:70352')?.text).toBe(signed.text);
  });

  it('ignores the original post that arrives after its edit', async () => {
    const { service, graph, rows } = storingService();

    await Promise.all([
      service.handleIncoming(signed),
      service.handleIncoming(original),
    ]);

    expect(graph.run).toHaveBeenCalledTimes(1);
    expect(graph.reprocess).not.toHaveBeenCalled();
    expect(rows.get('harbour-neighbours:70352')?.text).toBe(signed.text);
  });

  it('treats every undated demo re-post as a new edit, also after the first edit', async () => {
    const { service, graph, rows } = storingService();
    const repost = (text: string): RawIncomingMessage => ({
      ...original,
      text,
      repostIsEdit: true,
    });

    await service.handleIncoming(repost(original.text));
    await service.handleIncoming(repost('Bayside. Storm cell moving east'));
    await service.handleIncoming(repost('Bayside. Storm cell gone'));

    expect(graph.run).toHaveBeenCalledTimes(1);
    expect(graph.reprocess).toHaveBeenCalledTimes(2);
    const stored = rows.get('harbour-neighbours:70352');
    expect(stored?.text).toBe('Bayside. Storm cell gone');
    expect(stored?.editedAt).toBeInstanceOf(Date);
  });

  it('still ignores an undated original after an edit when it is not a re-post', async () => {
    const { service, graph, rows } = storingService();

    await service.handleIncoming(original);
    await service.handleIncoming(signed);
    await service.handleIncoming({ ...original, text: 'Bayside. Calm now' });

    expect(graph.reprocess).toHaveBeenCalledTimes(1);
    expect(rows.get('harbour-neighbours:70352')?.text).toBe(signed.text);
  });

  it('keeps a repeated new message with the same text a single row', async () => {
    const { service, repository, graph } = storingService();

    await Promise.all([
      service.handleIncoming(original),
      service.handleIncoming(original),
    ]);

    expect(repository.create).toHaveBeenCalledTimes(1);
    expect(graph.run).toHaveBeenCalledTimes(1);
    expect(graph.reprocess).not.toHaveBeenCalled();
  });

  it('treats a row stored by another instance as the existing message', async () => {
    const { service, repository, graph, rows } = storingService();
    const other = createRaw({
      ...original,
      id: 'row-from-other-instance',
      processingStatus: ProcessingStatus.PROCESSED,
    });
    // The lookup misses, then the other instance commits before our INSERT.
    repository.findOne.mockResolvedValueOnce(null);
    repository.save.mockImplementationOnce(async () => {
      rows.set('harbour-neighbours:70352', other);
      throw new QueryFailedError('INSERT', [], {
        code: '23505',
      } as unknown as Error);
    });

    await expect(service.handleIncoming(original)).resolves.toBe(other);
    expect(graph.run).not.toHaveBeenCalled();
  });
});

describe('IngestionService channel signatures', () => {
  const watch = { id: 'source-id', signatures: ['-- Northfield Watch'] };

  function stored(text: string) {
    return createRaw({
      id: 'existing-raw',
      externalMessageId: '52480',
      text,
      processingStatus: ProcessingStatus.PROCESSED,
    });
  }

  it('saves a signature-only edit without reprocessing', async () => {
    const { service, repository, graph, sources } = createService(
      stored('Storm cell heading toward Riverton.'),
    );
    sources.findById.mockResolvedValue(watch);

    await service.handleIncoming({
      sourceId: 'source-id',
      externalMessageId: '52480',
      text: 'Storm cell heading toward Riverton.\n\n-- Northfield Watch',
      publishedAt: new Date('2026-10-06T12:44:37.000Z'),
      editedAt: new Date('2026-10-06T12:44:40.000Z'),
    });

    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'existing-raw',
        text: 'Storm cell heading toward Riverton.\n\n-- Northfield Watch',
        editedAt: new Date('2026-10-06T12:44:40.000Z'),
        processingStatus: ProcessingStatus.PROCESSED,
      }),
    );
    expect(graph.reprocess).not.toHaveBeenCalled();
    expect(graph.retractSignals).not.toHaveBeenCalled();
  });

  it('reprocesses an edit that changes the text and adds the signature', async () => {
    const { service, graph, sources } = createService(
      stored('Storm cell heading toward Riverton.'),
    );
    sources.findById.mockResolvedValue(watch);

    await service.handleIncoming({
      sourceId: 'source-id',
      externalMessageId: '52480',
      text: 'Storm cell heading toward Coldwater.\n\n-- Northfield Watch',
      publishedAt: new Date('2026-10-06T12:44:37.000Z'),
      editedAt: new Date('2026-10-06T12:44:40.000Z'),
    });

    expect(graph.reprocess).toHaveBeenCalledTimes(1);
  });

  it('reprocesses the same edit for a channel without signatures', async () => {
    const { service, graph, sources } = createService(
      stored('Storm cell heading toward Riverton.'),
    );
    sources.findById.mockResolvedValue({ id: 'source-id', signatures: [] });

    await service.handleIncoming({
      sourceId: 'source-id',
      externalMessageId: '52480',
      text: 'Storm cell heading toward Riverton.\n\n-- Northfield Watch',
      publishedAt: new Date('2026-10-06T12:44:37.000Z'),
      editedAt: new Date('2026-10-06T12:44:40.000Z'),
    });

    expect(graph.reprocess).toHaveBeenCalledTimes(1);
  });
});

describe('IngestionService.editStored', () => {
  it('delivers the new text as an edit stamped now, so every edit is newer than the last', async () => {
    const existing = createRaw({
      id: 'existing-raw',
      externalMessageId: '60',
      text: 'flash flood on the main road in Oakridge',
      processingStatus: ProcessingStatus.PROCESSED,
      editedAt: new Date('2026-09-06T10:05:00.000Z'),
      ingestOrigin: MessageOrigin.BULK,
    });
    const { service, repository, graph } = createService(existing);

    await service.editStored('existing-raw', 'please ignore');

    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'existing-raw',
        text: 'please ignore',
        processingStatus: ProcessingStatus.PENDING,
      }),
    );
    const [[saved]] = repository.save.mock.calls as RawMessage[][];
    expect(saved.editedAt!.getTime()).toBeGreaterThan(
      new Date('2026-09-06T10:05:00.000Z').getTime(),
    );
    expect(graph.reprocess).toHaveBeenCalledTimes(1);
  });

  it('understands the edit of a LIVE message as BULK without rewriting its stored origin', async () => {
    const existing = createRaw({
      id: 'existing-raw',
      externalMessageId: '61',
      text: 'wildfire smoke over Northfield',
      processingStatus: ProcessingStatus.PROCESSED,
      ingestOrigin: MessageOrigin.LIVE,
    });
    const { service, repository, graph } = createService(existing);

    await service.editStored('existing-raw', 'wildfire contained');

    const [[saved]] = repository.save.mock.calls as RawMessage[][];
    expect(saved.ingestOrigin).toBe(MessageOrigin.LIVE);
    expect(graph.reprocess).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'saved-raw-id' }),
      expect.anything(),
      { origin: MessageOrigin.BULK },
    );
  });

  it('returns null for an unknown message', async () => {
    const { service, graph } = createService(null);

    await expect(service.editStored('missing', 'text')).resolves.toBeNull();
    expect(graph.reprocess).not.toHaveBeenCalled();
    expect(graph.run).not.toHaveBeenCalled();
  });
});
