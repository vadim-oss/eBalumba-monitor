import {
  InfoEventStatus,
  InfoHorizon,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../common/enums';
import { InfoEvent } from './entities/info-event.entity';
import { Signal } from './entities/signal.entity';
import { InfoAggregationService } from './info-aggregation.service';

describe('InfoAggregationService.aggregate gate', () => {
  it('does not open a transaction for THREAT signals', async () => {
    const transaction = jest.fn();
    const service = new InfoAggregationService({
      manager: { transaction },
    } as never);

    await expect(
      service.aggregate({
        kind: SignalKind.THREAT,
        threatType: ThreatType.STORM_WIND,
        action: ThreatAction.START,
        infoHorizon: InfoHorizon.SHORT_LIVED,
      } as Signal),
    ).resolves.toEqual([]);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('does not open a transaction for INFO without a horizon', async () => {
    const transaction = jest.fn();
    const service = new InfoAggregationService({
      manager: { transaction },
    } as never);

    await expect(
      service.aggregate({
        kind: SignalKind.INFO,
        threatType: ThreatType.FLOOD_COASTAL,
        infoHorizon: null,
      } as Signal),
    ).resolves.toEqual([]);
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe('InfoAggregationService append', () => {
  const evidenceAt = new Date('2026-10-06T12:00:00.000Z');
  const signal = {
    id: 'signal-1',
    kind: SignalKind.INFO,
    threatType: ThreatType.FLOOD_COASTAL,
    infoHorizon: InfoHorizon.SHORT_LIVED,
  } as Signal;
  const identity = {
    scopeType: 'STATE',
    countryId: 'arcadia',
    stateId: 'lakeshire',
    horizon: InfoHorizon.SHORT_LIVED,
  };

  /** A manager whose row lock answers `locked` and whose item insert adds `inserted` rows. */
  function managerWith(locked: InfoEvent | null, inserted: number) {
    const builder = {
      setLock: () => builder,
      where: () => builder,
      getOne: jest.fn(async () => locked),
      insert: () => builder,
      into: () => builder,
      values: () => builder,
      orIgnore: () => builder,
      returning: () => builder,
      execute: jest.fn(async () => ({
        raw: Array.from({ length: inserted }, (_, index) => ({ id: index })),
      })),
    };
    const repository = {
      create: jest.fn((value: Partial<InfoEvent>) => value),
      save: jest.fn(async (value: Partial<InfoEvent>) => ({
        id: value.id ?? 'event-new',
        ...value,
      })),
      delete: jest.fn(),
    };
    return {
      manager: {
        createQueryBuilder: () => builder,
        getRepository: () => repository,
      },
      repository,
    };
  }

  function append(manager: unknown, event: InfoEvent) {
    const service = new InfoAggregationService({} as never);
    return service['appendToEvent'](manager as never, event, {
      signal,
      identity: identity as never,
      evidenceAt,
    });
  }

  const active = {
    id: 'event-1',
    status: InfoEventStatus.ACTIVE,
    horizon: InfoHorizon.SHORT_LIVED,
    lastEvidenceAt: evidenceAt,
    expiresAt: evidenceAt,
    version: 3,
  } as InfoEvent;

  it('reports a new event as created when the open row expired meanwhile', async () => {
    const { manager } = managerWith(null, 1);

    const result = await append(manager, active);

    expect(result).toEqual(
      expect.objectContaining({
        created: true,
        event: expect.objectContaining({
          id: 'event-new',
          version: 1,
        }) as unknown,
      }),
    );
  });

  it('returns nothing to publish when the signal is already an item of the event', async () => {
    const { manager, repository } = managerWith({ ...active }, 0);

    await expect(append(manager, active)).resolves.toBeNull();
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('bumps the version of the open event it joins', async () => {
    const { manager } = managerWith({ ...active }, 1);

    const result = await append(manager, active);

    expect(result?.created).toBe(false);
    expect(result?.event.version).toBe(4);
  });
});
