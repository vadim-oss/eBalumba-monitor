import { EntityManager } from 'typeorm';
import {
  ClaimContextRelation,
  ThreatScope,
  ThreatStatus,
  ThreatType,
} from '../common/enums';
import { Signal } from './entities/signal.entity';
import { ThreatEvent } from './entities/threat-event.entity';
import { EvidenceMerger } from './evidence-merger';
import { ReplyContextAggregation } from './reply-context-aggregation';
import { endThreatEvent } from './threat-event-closer';
import { lockEventForUpdate } from './threat-event-queries';

jest.mock('./threat-event-queries', () => ({
  ...jest.requireActual<object>('./threat-event-queries'),
  lockEventForUpdate: jest.fn(),
}));
jest.mock('./threat-event-closer', () => ({
  endThreatEvent: jest.fn(),
}));

const lockEvent = jest.mocked(lockEventForUpdate);
const endEvent = jest.mocked(endThreatEvent);

function event(overrides: Partial<ThreatEvent>): ThreatEvent {
  return {
    id: 'evt-source',
    threatType: ThreatType.FLOOD,
    status: ThreatStatus.ACTIVE,
    scopeType: ThreatScope.COMMUNITY,
    countryId: 'arcadia',
    stateId: 'lakeshire',
    communityId: 'port-aldin',
    districtId: null,
    ...overrides,
  } as ThreatEvent;
}

function rerouteSignal(overrides: Partial<Signal> = {}): Signal {
  return {
    id: 'sig-reroute',
    threatType: ThreatType.FLOOD,
    countryIds: ['arcadia'],
    stateIds: ['lakeshire'],
    communityIds: ['bayside'],
    districtIds: [],
    contextRelation: ClaimContextRelation.REROUTE,
    contextRawMessageId: 'parent-raw',
    ...overrides,
  } as Signal;
}

function harness(target: ThreatEvent | null) {
  const source = event({});
  const evidence = {
    eventsOfMessage: jest.fn(async () => [source]),
    currentEvidenceOf: jest.fn(async () => null),
    attach: jest.fn(async () => true),
    copyEvidence: jest.fn(async () => undefined),
    refreshEvent: jest.fn(async (_m: unknown, refreshed: ThreatEvent) => ({
      ...refreshed,
      version: refreshed.version + 1,
    })),
  };
  const manager = { query: jest.fn(async () => []) };
  const aggregation = new ReplyContextAggregation(
    evidence as unknown as EvidenceMerger,
    async () => target,
  );
  lockEvent.mockImplementation(async (_manager, id) =>
    id === source.id ? source : target,
  );
  return {
    reroute: (signal: Signal = rerouteSignal()) =>
      aggregation.reroute(
        manager as unknown as EntityManager,
        signal,
        new Date('2026-10-06T12:00:00.000Z'),
      ),
    evidence,
    source,
  };
}

describe('ReplyContextAggregation.reroute', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('throws when the source cannot be ended after the merge wrote evidence, so the transaction rolls back', async () => {
    const target = event({ id: 'evt-target', communityId: 'bayside' });
    const { reroute, evidence } = harness(target);
    endEvent.mockResolvedValue(null);

    await expect(reroute()).rejects.toThrow(
      'Failed to merge rerouted ThreatEvent evt-source into evt-target',
    );
    expect(evidence.copyEvidence).toHaveBeenCalled();
  });

  it('writes nothing when the signal is already evidence of the target', async () => {
    const target = event({ id: 'evt-target', communityId: 'bayside' });
    const { reroute, evidence } = harness(target);
    evidence.attach.mockResolvedValue(false);

    await expect(reroute()).resolves.toEqual([]);
    expect(evidence.copyEvidence).not.toHaveBeenCalled();
    expect(endEvent).not.toHaveBeenCalled();
  });

  it('merges the source into the target and ends the source', async () => {
    const target = event({ id: 'evt-target', communityId: 'bayside' });
    const { reroute, source } = harness(target);
    endEvent.mockResolvedValue({ ...source, status: ThreatStatus.ENDED });

    const results = await reroute();

    expect(results.map((result) => result.event.id)).toEqual([
      'evt-target',
      'evt-source',
    ]);
  });

  it('checks the new scope before attaching evidence on a move', async () => {
    const { reroute, evidence } = harness(null);

    await expect(
      reroute(
        rerouteSignal({ countryIds: [], stateIds: [], communityIds: [] }),
      ),
    ).resolves.toEqual([]);
    expect(evidence.attach).not.toHaveBeenCalled();
  });

  it('throws when the moved event cannot be refreshed after the evidence was attached', async () => {
    const { reroute, evidence } = harness(null);
    evidence.refreshEvent.mockResolvedValue(null as never);

    await expect(reroute()).rejects.toThrow(
      'Failed to move ThreatEvent evt-source on reroute',
    );
    expect(evidence.attach).toHaveBeenCalled();
  });
});
