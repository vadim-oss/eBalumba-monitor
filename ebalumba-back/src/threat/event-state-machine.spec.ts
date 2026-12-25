import { ThreatStatus } from '../common/enums';
import {
  EventStateMachine,
  IllegalThreatStatusTransitionError,
  THREAT_STATUS_TRANSITIONS,
  threatEventStateMachine,
} from './event-state-machine';

const { ACTIVE, STALE, ENDED } = ThreatStatus;

/** The full lifecycle, every (from, to) pair spelled out. */
const EXPECTED: Array<[ThreatStatus, ThreatStatus, boolean]> = [
  [ACTIVE, ACTIVE, true],
  [ACTIVE, STALE, true],
  [ACTIVE, ENDED, true],
  [STALE, ACTIVE, false],
  [STALE, STALE, true],
  [STALE, ENDED, true],
  [ENDED, ACTIVE, false],
  [ENDED, STALE, false],
  [ENDED, ENDED, false],
];

describe('EventStateMachine', () => {
  const machine = threatEventStateMachine;

  it('enumerates every (from, to) pair of ThreatStatus', () => {
    const statuses = Object.values(ThreatStatus);
    expect(EXPECTED).toHaveLength(statuses.length * statuses.length);
    for (const from of statuses) {
      for (const to of statuses) {
        expect(
          EXPECTED.filter(([f, t]) => f === from && t === to),
        ).toHaveLength(1);
      }
    }
  });

  it.each(EXPECTED.filter(([, , allowed]) => allowed))(
    'allows %s -> %s',
    (from, to) => {
      expect(machine.allows(from, to)).toBe(true);
      expect(() => machine.assertTransition(from, to, 'event-1')).not.toThrow();
    },
  );

  it.each(EXPECTED.filter(([, , allowed]) => !allowed))(
    'forbids %s -> %s with a typed error',
    (from, to) => {
      expect(machine.allows(from, to)).toBe(false);
      let thrown: unknown;
      try {
        machine.assertTransition(from, to, 'event-1');
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(IllegalThreatStatusTransitionError);
      expect(thrown).toMatchObject({ from, to, threatEventId: 'event-1' });
    },
  );

  it('treats ENDED as the only terminal status', () => {
    expect(
      Object.values(ThreatStatus).filter((s) => machine.isTerminal(s)),
    ).toEqual([ENDED]);
  });

  it('derives the source statuses writers use in their WHERE guards', () => {
    expect(machine.sourcesOf(ACTIVE)).toEqual([ACTIVE]);
    expect(machine.sourcesOf(ENDED).sort()).toEqual([ACTIVE, STALE].sort());
    expect(machine.sourcesOf(STALE).sort()).toEqual([ACTIVE, STALE].sort());
  });

  it('lists the statuses a writer may update in place', () => {
    expect(machine.updatableInPlace().sort()).toEqual([ACTIVE, STALE].sort());
  });

  it('guards a writer-chosen subset of sources', () => {
    expect(machine.guardSources([ACTIVE], STALE)).toEqual([ACTIVE]);
    expect(machine.guardSources([ACTIVE, STALE], ENDED)).toEqual([
      ACTIVE,
      STALE,
    ]);
    expect(() => machine.guardSources([ACTIVE, ENDED], ENDED)).toThrow(
      IllegalThreatStatusTransitionError,
    );
    expect(() => machine.guardSources([STALE], ACTIVE)).toThrow(
      IllegalThreatStatusTransitionError,
    );
  });

  it('accepts a custom transition table', () => {
    const strict = new EventStateMachine({
      ...THREAT_STATUS_TRANSITIONS,
      [ACTIVE]: [ENDED],
    });
    expect(strict.allows(ACTIVE, STALE)).toBe(false);
    expect(strict.allows(ACTIVE, ENDED)).toBe(true);
  });
});
