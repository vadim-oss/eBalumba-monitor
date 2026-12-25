import type { Repository } from 'typeorm';
import {
  ProcessingStatus,
  ResolutionMethod,
  SignalKind,
  ThreatAction,
  ThreatStatus,
  ThreatType,
} from '../common/enums';
import type { Region } from '../geo/entities/region.entity';
import type { RawMessage } from '../ingestion/entities/raw-message.entity';
import type { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import type { Source } from '../source/entities/source.entity';
import type { Signal } from '../threat/entities/signal.entity';
import type { ThreatEventEvidence } from '../threat/entities/threat-event-evidence.entity';
import type { ThreatEvent } from '../threat/entities/threat-event.entity';
import { MessageRunInsightsService } from './message-run-insights.service';

const RAW = {
  id: 'raw-1',
  sourceId: 'source-1',
  externalMessageId: '101',
  text: 'Tornado spotted near Riverton',
  processingStatus: ProcessingStatus.PROCESSED,
  editedAt: null,
} as RawMessage;

const SIGNAL = {
  id: 'signal-1',
  kind: SignalKind.THREAT,
  action: ThreatAction.START,
  threatType: ThreatType.STORM_TORNADO,
  resolutionMethod: ResolutionMethod.DETERMINISTIC,
  totalConfidence: 0.528,
  locationSource: null,
  countryIds: ['id-arcadia'],
  stateIds: ['id-northfield'],
  communityIds: ['id-riverton'],
  retractedAt: null,
  retractionReason: null,
} as unknown as Signal;

function repository<T extends object>(
  methods: Record<string, jest.Mock>,
): Repository<T> {
  return methods as unknown as Repository<T>;
}

function setup(raw: RawMessage | null = RAW) {
  const signals = { find: jest.fn().mockResolvedValue([SIGNAL]) };
  const evidence = {
    find: jest
      .fn()
      .mockResolvedValue([{ signalId: 'signal-1', threatEventId: 'event-1' }]),
  };
  const events = {
    find: jest.fn().mockResolvedValue([
      {
        id: 'event-1',
        status: ThreatStatus.ACTIVE,
        version: 2,
        confidence: 0.756,
      },
    ]),
  };
  const regions = {
    find: jest.fn().mockResolvedValue([
      { id: 'id-riverton', code: 'RIVERTON' },
      { id: 'id-northfield', code: 'NORTHFIELD' },
    ]),
  };
  const service = new MessageRunInsightsService(
    repository<RawMessage>({ findOne: jest.fn().mockResolvedValue(raw) }),
    repository<Source>({
      findOne: jest.fn().mockResolvedValue({ externalId: 'northfield-watch' }),
    }),
    repository<MessageUnderstandingRun>({
      findOne: jest.fn().mockResolvedValue(null),
    }),
    repository<Signal>(signals),
    repository<ThreatEventEvidence>(evidence),
    repository<ThreatEvent>(events),
    repository<Region>(regions),
  );
  return { service, signals, evidence };
}

describe('MessageRunInsightsService', () => {
  it('joins the message, its signals, their events and region codes', async () => {
    const { service } = setup();

    const insight = await service.forMessage('raw-1');

    expect(insight).toMatchObject({
      rawMessageId: 'raw-1',
      sourceExternalId: 'northfield-watch',
      run: null,
      signals: [
        {
          id: 'signal-1',
          regionCodes: ['RIVERTON'],
          threatEvents: [
            {
              id: 'event-1',
              status: ThreatStatus.ACTIVE,
              version: 2,
              confidence: 0.756,
            },
          ],
        },
      ],
    });
  });

  it('returns null for an unknown message without further queries', async () => {
    const { service, signals } = setup(null);

    await expect(service.forMessage('missing')).resolves.toBeNull();
    expect(signals.find).not.toHaveBeenCalled();
  });

  it('skips the evidence lookup for a message without signals', async () => {
    const { service, signals, evidence } = setup();
    signals.find.mockResolvedValue([]);

    const insight = await service.forMessage('raw-1');

    expect(insight?.signals).toEqual([]);
    expect(evidence.find).not.toHaveBeenCalled();
  });
});
