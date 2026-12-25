import { Logger } from '@nestjs/common';
import { SourceType } from '../common/enums';
import { SourceAdapterRegistry } from '../source/adapters/source-adapter.registry';
import type { RawIncomingMessage } from '../source/interfaces/raw-incoming-message.interface';
import type {
  RawMessageHandler,
  SourceAdapter,
} from '../source/interfaces/source-adapter.interface';
import { IngestionBootstrap } from './ingestion.bootstrap';
import { IngestionService } from './ingestion.service';

function telegramAdapter(enabled: boolean, start: jest.Mock): SourceAdapter {
  return {
    sourceType: SourceType.TELEGRAM,
    enabledBy: 'TELEGRAM_ENABLED',
    enabled: () => enabled,
    start,
    stop: jest.fn().mockResolvedValue(undefined),
    status: () => ({ state: 'stopped', detail: null }),
  };
}

function createBootstrap(adapter: SourceAdapter) {
  const handleIncoming = jest.fn().mockResolvedValue(undefined);
  const bootstrap = new IngestionBootstrap(
    { getAll: () => [adapter] } as unknown as SourceAdapterRegistry,
    { handleIncoming } as unknown as IngestionService,
  );
  return { bootstrap, handleIncoming };
}

describe('IngestionBootstrap', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('starts no adapter when Telegram is disabled and names the HTTP path', async () => {
    const start = jest.fn();
    const { bootstrap } = createBootstrap(telegramAdapter(false, start));

    await expect(bootstrap.start()).resolves.toBe(
      'No source adapter enabled (TELEGRAM_ENABLED=false); messages arrive through POST /api/v1/demo/messages',
    );
    expect(start).not.toHaveBeenCalled();
  });

  it('hands incoming messages of a started adapter to ingestion', async () => {
    let handler: RawMessageHandler | undefined;
    const start = jest.fn((received: RawMessageHandler) => {
      handler = received;
      return Promise.resolve();
    });
    const { bootstrap, handleIncoming } = createBootstrap(
      telegramAdapter(true, start),
    );

    await expect(bootstrap.start()).resolves.toBe(
      'Ingestion started: TELEGRAM (connecting)',
    );
    await handler?.({ externalMessageId: '1' } as RawIncomingMessage);

    expect(handleIncoming).toHaveBeenCalledWith({ externalMessageId: '1' });
  });

  it('connects in the background without failing startup', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const start = jest.fn().mockRejectedValue(new Error('network unreachable'));
    const { bootstrap } = createBootstrap(telegramAdapter(true, start));

    await expect(bootstrap.start()).resolves.toBe(
      'Ingestion started: TELEGRAM (connecting)',
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(start).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('source_adapter_start_failed'),
    );
  });
});
