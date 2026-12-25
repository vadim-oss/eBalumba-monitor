import { NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MessageOrigin, ProcessingStatus, SourceType } from '../common/enums';
import { MAX_FUTURE_SKEW_MS } from '../common/max-future-skew';
import type { Source } from '../source/entities/source.entity';
import type { SourceService } from '../source/source.service';
import { DemoIngestionController } from './demo-ingestion.controller';
import { DemoMessageDto, DemoMessageEditDto } from './dto/demo-message.dto';
import type { RawMessage } from './entities/raw-message.entity';
import type { IngestionService } from './ingestion.service';
import type { RawIncomingMessage } from '../source/interfaces/raw-incoming-message.interface';

const SOURCE_ID = '7d3c2f4e-1b0a-4c8e-9f6d-2a5b8c1e3f70';
const RAW_ID = '0f9e8d7c-6b5a-4392-8171-605f4e3d2c1b';
const TEXT = 'tornado spotted near Riverton heading toward Lakeshire Harbour';

function setup(source: Partial<Source> | null = { id: SOURCE_ID }) {
  const ingestion = {
    handleIncoming: jest.fn(async (message: RawIncomingMessage) =>
      Promise.resolve({
        id: RAW_ID,
        externalMessageId: message.externalMessageId,
        processingStatus: ProcessingStatus.PROCESSED,
      } as RawMessage),
    ),
    reprocessStored: jest.fn(),
    editStored: jest.fn(),
  };
  const sources = {
    findByExternalId: jest.fn().mockResolvedValue(source),
  };
  const controller = new DemoIngestionController(
    ingestion as unknown as IngestionService,
    sources as unknown as SourceService,
  );
  return { controller, ingestion, sources };
}

describe('DemoIngestionController', () => {
  it('ingests a message for the resolved source with BULK origin', async () => {
    const { controller, ingestion, sources } = setup();

    const result = await controller.ingest({
      sourceExternalId: 'northfield-watch',
      externalMessageId: '1',
      text: TEXT,
      publishedAt: '2026-10-06T12:00:00.000Z',
      replyToExternalMessageId: '0',
    });

    expect(sources.findByExternalId).toHaveBeenCalledWith(
      SourceType.HTTP_API,
      'northfield-watch',
    );
    expect(ingestion.handleIncoming).toHaveBeenCalledWith({
      sourceId: SOURCE_ID,
      externalMessageId: '1',
      text: TEXT,
      publishedAt: new Date('2026-10-06T12:00:00.000Z'),
      replyToExternalMessageId: '0',
      origin: MessageOrigin.BULK,
      repostIsEdit: true,
    });
    expect(result).toEqual({
      rawMessageId: RAW_ID,
      sourceExternalId: 'northfield-watch',
      externalMessageId: '1',
      processingStatus: ProcessingStatus.PROCESSED,
    });
  });

  it('stamps the receipt time when publishedAt is omitted', async () => {
    const { controller, ingestion } = setup();
    const before = Date.now();

    await controller.ingest({
      sourceExternalId: 'northfield-watch',
      externalMessageId: '2',
      text: TEXT,
    });

    const [message] = ingestion.handleIncoming.mock.calls[0];
    expect(message.publishedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(message.publishedAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(message.replyToExternalMessageId).toBeUndefined();
  });

  it('rejects an unknown source without touching ingestion', async () => {
    const { controller, ingestion } = setup(null);

    await expect(
      controller.ingest({
        sourceExternalId: 'nobody',
        externalMessageId: '1',
        text: TEXT,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(ingestion.handleIncoming).not.toHaveBeenCalled();
  });

  it('reprocesses a stored message', async () => {
    const { controller, ingestion } = setup();
    ingestion.reprocessStored.mockResolvedValue({
      rawMessageId: RAW_ID,
      processingStatus: ProcessingStatus.PROCESSED,
    });

    await expect(controller.reprocess(RAW_ID)).resolves.toEqual({
      rawMessageId: RAW_ID,
      processingStatus: ProcessingStatus.PROCESSED,
    });
    expect(ingestion.reprocessStored).toHaveBeenCalledWith(RAW_ID);
  });

  it('returns 404 when the stored message does not exist', async () => {
    const { controller, ingestion } = setup();
    ingestion.reprocessStored.mockResolvedValue(null);

    await expect(controller.reprocess(RAW_ID)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('DemoIngestionController edit', () => {
  it('delivers the new text as a source edit of the stored message', async () => {
    const { controller, ingestion } = setup();
    ingestion.editStored.mockResolvedValue({
      id: RAW_ID,
      processingStatus: ProcessingStatus.PROCESSED,
    });

    await expect(
      controller.edit(RAW_ID, { text: 'please ignore' }),
    ).resolves.toEqual({
      rawMessageId: RAW_ID,
      processingStatus: ProcessingStatus.PROCESSED,
    });
    expect(ingestion.editStored).toHaveBeenCalledWith(RAW_ID, 'please ignore');
  });

  it('returns 404 when the stored message does not exist', async () => {
    const { controller, ingestion } = setup();
    ingestion.editStored.mockResolvedValue(null);

    await expect(
      controller.edit(RAW_ID, { text: 'please ignore' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('requires a non-empty text', async () => {
    const errors = await validate(
      plainToInstance(DemoMessageEditDto, { text: '' }),
    );
    expect(errors.map((error) => error.property)).toEqual(['text']);
  });
});

describe('DemoMessageDto', () => {
  async function errorsFor(body: Record<string, unknown>): Promise<string[]> {
    const errors = await validate(plainToInstance(DemoMessageDto, body));
    return errors.map((error) => error.property).sort();
  }

  it('accepts a complete body', async () => {
    await expect(
      errorsFor({
        sourceExternalId: 'lakeshire-spotters',
        externalMessageId: '42',
        text: 'hail over Lakeshire Harbour',
        publishedAt: '2026-10-06T12:00:00Z',
        replyToExternalMessageId: '41',
      }),
    ).resolves.toEqual([]);
  });

  it('requires source, message id and text', async () => {
    await expect(errorsFor({})).resolves.toEqual([
      'externalMessageId',
      'sourceExternalId',
      'text',
    ]);
  });

  it('rejects an empty text and a malformed publishedAt', async () => {
    await expect(
      errorsFor({
        sourceExternalId: 'northfield-watch',
        externalMessageId: '1',
        text: '',
        publishedAt: 'yesterday',
      }),
    ).resolves.toEqual(['publishedAt', 'text']);
  });

  it('accepts a publishedAt within the clock skew and rejects a later one', async () => {
    const message = (publishedAt: Date) => ({
      sourceExternalId: 'northfield-watch',
      externalMessageId: '1',
      text: 'hail over Northfield',
      publishedAt: publishedAt.toISOString(),
    });
    const now = Date.now();

    await expect(
      errorsFor(message(new Date(now + MAX_FUTURE_SKEW_MS - 60_000))),
    ).resolves.toEqual([]);
    await expect(
      errorsFor(message(new Date(now + MAX_FUTURE_SKEW_MS + 60_000))),
    ).resolves.toEqual(['publishedAt']);
    await expect(
      errorsFor(message(new Date('2099-01-01T00:00:00Z'))),
    ).resolves.toEqual(['publishedAt']);
  });
});
