import { SignalRetractionReason } from '../common/enums';
import type { RawMessage } from '../ingestion/entities/raw-message.entity';
import type { InfoEvent } from '../threat/entities/info-event.entity';
import type { ThreatEvent } from '../threat/entities/threat-event.entity';
import { RetractionCoordinator } from './retraction-coordinator';

const RAW = { id: 'raw-1' } as RawMessage;

function threatEvent(id: string): ThreatEvent {
  return { id, version: 2 } as ThreatEvent;
}

function infoEvent(id: string): InfoEvent {
  return { id, version: 1 } as InfoEvent;
}

type PublishMock<E> = jest.Mock<Promise<void>, [E]>;

function publishMock<E>(): PublishMock<E> {
  return jest.fn<Promise<void>, [E]>(() => Promise.resolve());
}

function logged(line: string): Record<string, unknown> {
  return JSON.parse(line) as Record<string, unknown>;
}

function coordinator(input: {
  threatEvents?: ThreatEvent[];
  infoEvents?: InfoEvent[];
  publishThreatUpdated?: PublishMock<ThreatEvent>;
  publishInfoUpdated?: PublishMock<InfoEvent>;
}) {
  const retractFromRawMessage = jest.fn(async () => input.threatEvents ?? []);
  const retractInfo = jest.fn(async () => input.infoEvents ?? []);
  const sse = {
    publishThreatUpdated:
      input.publishThreatUpdated ?? publishMock<ThreatEvent>(),
    publishInfoUpdated: input.publishInfoUpdated ?? publishMock<InfoEvent>(),
  };
  const logger = {
    log: jest.fn<void, [string]>(),
    error: jest.fn<void, [string]>(),
  };
  const instance = new RetractionCoordinator(
    { retractFromRawMessage } as never,
    { retractFromRawMessage: retractInfo } as never,
    sse as never,
  );
  Object.assign(instance, { logger });
  return { instance, retractFromRawMessage, retractInfo, sse, logger };
}

describe('RetractionCoordinator', () => {
  it('retracts threat and info output of the message with the given reason', async () => {
    const { instance, retractFromRawMessage, retractInfo } = coordinator({});

    await instance.retractSignals(
      RAW,
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );

    expect(retractFromRawMessage).toHaveBeenCalledWith(
      'raw-1',
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );
    expect(retractInfo).toHaveBeenCalledWith(
      'raw-1',
      SignalRetractionReason.SOURCE_MESSAGE_DELETED,
    );
  });

  it('announces every changed event once', async () => {
    const { instance, sse } = coordinator({
      threatEvents: [
        threatEvent('event-1'),
        threatEvent('event-2'),
        threatEvent('event-1'),
      ],
      infoEvents: [infoEvent('info-1'), infoEvent('info-1')],
    });

    await instance.retractSignals(
      RAW,
      SignalRetractionReason.SOURCE_MESSAGE_EDITED,
    );

    expect(
      sse.publishThreatUpdated.mock.calls.map(([event]) => event.id),
    ).toEqual(['event-1', 'event-2']);
    expect(
      sse.publishInfoUpdated.mock.calls.map(([event]) => event.id),
    ).toEqual(['info-1']);
  });

  it('keeps going when an SSE publish fails and logs which event it was', async () => {
    const publishThreatUpdated = publishMock<ThreatEvent>();
    publishThreatUpdated.mockRejectedValueOnce(new Error('sse down'));
    const publishInfoUpdated = publishMock<InfoEvent>();
    publishInfoUpdated.mockRejectedValue(new Error('sse down'));
    const { instance, logger } = coordinator({
      threatEvents: [threatEvent('event-1'), threatEvent('event-2')],
      infoEvents: [infoEvent('info-1')],
      publishThreatUpdated,
      publishInfoUpdated,
    });

    await expect(
      instance.retractSignals(
        RAW,
        SignalRetractionReason.SOURCE_MESSAGE_EDITED,
      ),
    ).resolves.toBeUndefined();

    expect(publishThreatUpdated).toHaveBeenCalledTimes(2);
    const errors = logger.error.mock.calls.map(([line]) => logged(line));
    expect(errors).toEqual([
      expect.objectContaining({
        event: 'source_message_retract_publish_failed',
        threatEventId: 'event-1',
      }),
      expect.objectContaining({
        event: 'source_message_info_retract_publish_failed',
        infoEventId: 'info-1',
      }),
    ]);
  });

  it('logs one summary line with the number of threat events touched', async () => {
    const { instance, logger } = coordinator({
      threatEvents: [threatEvent('event-1')],
    });

    await instance.retractSignals(
      RAW,
      SignalRetractionReason.SOURCE_MESSAGE_EDITED,
    );

    expect(logger.log).toHaveBeenCalledTimes(1);
    expect(logged(logger.log.mock.calls[0][0])).toEqual({
      event: 'source_message_signals_retracted',
      reason: SignalRetractionReason.SOURCE_MESSAGE_EDITED,
      rawMessageId: 'raw-1',
      threatEvents: 1,
    });
  });
});
