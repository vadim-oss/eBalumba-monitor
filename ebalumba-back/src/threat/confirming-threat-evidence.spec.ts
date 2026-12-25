import { MovementDirection, SignalKind, ThreatAction } from '../common/enums';
import { Signal } from './entities/signal.entity';
import { ThreatEventEvidence } from './entities/threat-event-evidence.entity';
import {
  confirmingEvidenceOf,
  independentSourceConfidences,
  lastEvidenceAtFrom,
  movementDirectionFrom,
} from './confirming-threat-evidence';

function signal(overrides: Partial<Signal>): Signal {
  return {
    id: 'signal-1',
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    retractedAt: null,
    totalConfidence: 0.3,
    movementDirection: null,
    ...overrides,
  } as Signal;
}

function evidence(
  overrides: Partial<ThreatEventEvidence>,
): ThreatEventEvidence {
  return {
    id: 'e1',
    threatEventId: 'event-1',
    signalId: 'signal-1',
    sourceId: 'source-1',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  } as ThreatEventEvidence;
}

describe('independentSourceConfidences', () => {
  it('uses the latest active evidence per sourceId', () => {
    const earlier = signal({
      id: 's-early',
      totalConfidence: 0.3,
      movementDirection: MovementDirection.NORTH,
    });
    const later = signal({
      id: 's-late',
      totalConfidence: 0.8,
      movementDirection: MovementDirection.EAST,
    });
    const other = signal({
      id: 's-other',
      totalConfidence: 0.4,
      movementDirection: null,
    });
    const remaining = confirmingEvidenceOf(
      [
        evidence({
          id: 'e-early',
          signalId: 's-early',
          sourceId: 'source-1',
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
        }),
        evidence({
          id: 'e-late',
          signalId: 's-late',
          sourceId: 'source-1',
          createdAt: new Date('2026-01-01T00:02:00.000Z'),
        }),
        evidence({
          id: 'e-other',
          signalId: 's-other',
          sourceId: 'source-2',
          createdAt: new Date('2026-01-01T00:01:00.000Z'),
        }),
      ],
      [earlier, later, other],
    );

    expect(independentSourceConfidences(remaining)).toEqual([0.8, 0.4]);
    expect(lastEvidenceAtFrom(remaining)).toEqual(
      new Date('2026-01-01T00:02:00.000Z'),
    );
    expect(movementDirectionFrom(remaining)).toBe(MovementDirection.EAST);
  });

  it('breaks createdAt ties by evidence.id so the later id wins', () => {
    const sameTime = new Date('2026-01-01T00:00:00.000Z');
    const remaining = confirmingEvidenceOf(
      [
        evidence({
          id: 'e-a',
          signalId: 's-a',
          sourceId: 'source-1',
          createdAt: sameTime,
        }),
        evidence({
          id: 'e-b',
          signalId: 's-b',
          sourceId: 'source-1',
          createdAt: sameTime,
        }),
      ],
      [
        signal({ id: 's-a', totalConfidence: 0.3 }),
        signal({ id: 's-b', totalConfidence: 0.8 }),
      ],
    );
    expect(independentSourceConfidences(remaining)).toEqual([0.8]);
  });
});

describe('lastEvidenceAtFrom', () => {
  it('uses the publication time of the newest source message, not the evidence insert time', () => {
    const published = (iso: string) =>
      ({ publishedAt: new Date(iso) }) as Signal['rawMessage'];
    const older = signal({
      id: 's-older',
      rawMessage: published('2026-01-01T00:00:00.000Z'),
    });
    const newer = signal({
      id: 's-newer',
      rawMessage: published('2026-01-01T00:05:00.000Z'),
    });
    const remaining = confirmingEvidenceOf(
      [
        evidence({
          id: 'e-newer',
          signalId: 's-newer',
          createdAt: new Date('2026-01-01T01:00:00.000Z'),
        }),
        evidence({
          id: 'e-older',
          signalId: 's-older',
          createdAt: new Date('2026-01-01T02:00:00.000Z'),
        }),
      ],
      [older, newer],
    );

    expect(remaining.map((item) => item.signal.id)).toEqual([
      's-older',
      's-newer',
    ]);
    expect(lastEvidenceAtFrom(remaining)).toEqual(
      new Date('2026-01-01T00:05:00.000Z'),
    );
  });
});
