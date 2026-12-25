import {
  ClaimContextRelation,
  ClaimLocationSource,
  InfoHorizon,
  LocationMentionRole,
  MovementDirection,
  RegionType,
  ResolutionMethod,
  SignalKind,
  SignalRetractionReason,
  ThreatAction,
  ThreatType,
} from '../common/enums';
import { Signal } from './entities/signal.entity';
import { SignalService } from './signal.service';
import type { DistrictLookupRegion } from './signal-district';
import { ProcessingState } from '../processing/state/processing-state';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import { claimFingerprint } from '../processing/claims/claim-fingerprint';

function startSignal(overrides: Partial<Signal> = {}): Signal {
  return {
    id: overrides.id ?? 's1',
    rawMessageId: 'raw-1',
    claimIndex: 0,
    claimFingerprint: overrides.claimFingerprint ?? 'fp-start-1',
    evidenceText: 'high winds over Port Aldin',
    relationConfidence: 0.9,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    stateIds: ['state-1'],
    communityIds: ['community-1'],
    settlementIds: [],
    sourceConfidence: 0.8,
    locationConfidence: 0.9,
    threatConfidence: 0.7,
    totalConfidence: 0.7,
    resolutionMethod: ResolutionMethod.RULE,
    locationResolution: null,
    retractedAt: null,
    retractionReason: null,
    ...overrides,
  } as Signal;
}

function claim(overrides: Partial<ResolvedClaim> = {}): ResolvedClaim {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    locationMention: {
      text: 'Port Aldin',
      start: 16,
      end: 26,
      role: LocationMentionRole.TARGET,
    },
    location: {
      countryId: null,
      stateId: 'state-1',
      communityId: 'community-1',
      settlementId: null,
    },
    evidenceText: 'high winds over Port Aldin',
    locationConfidence: 0.9,
    threatConfidence: 0.88,
    relationConfidence: 0.9,
    totalConfidence: 0.6,
    reasoningSummary: 'rule',
    movementDirection: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: [],
    ...overrides,
  };
}

/** A repository double whose manager runs the transaction callback against the same rows. */
function createMemoryRepo(initial: Signal[] = []) {
  const rows = [...initial];
  let seq = rows.length;
  const store = {
    create: jest.fn((value: Partial<Signal>) => ({ ...value })),
    find: jest.fn(async (opts?: { where?: { rawMessageId?: string } }) => {
      const rawMessageId = opts?.where?.rawMessageId;
      return rows.filter((row) =>
        rawMessageId ? row.rawMessageId === rawMessageId : true,
      );
    }),
    findOne: jest.fn(
      async (opts: {
        where: { rawMessageId: string; claimFingerprint: string };
      }) => {
        return (
          rows.find(
            (row) =>
              row.rawMessageId === opts.where.rawMessageId &&
              row.claimFingerprint === opts.where.claimFingerprint,
          ) ?? null
        );
      },
    ),
    save: jest.fn(async (value: Signal) => {
      if (value.id) {
        const index = rows.findIndex((row) => row.id === value.id);
        if (index >= 0) {
          rows[index] = value;
          return value;
        }
      }
      const duplicate = rows.find(
        (row) =>
          row.rawMessageId === value.rawMessageId &&
          row.claimFingerprint === value.claimFingerprint,
      );
      if (duplicate) {
        throw new Error(
          `unique violation (rawMessageId, claimFingerprint)=(${value.rawMessageId}, ${value.claimFingerprint})`,
        );
      }
      const saved = { ...value, id: value.id ?? `id-${++seq}` };
      rows.push(saved);
      return saved;
    }),
    rows,
  };
  const manager = {
    transaction: <T>(
      work: (trx: { getRepository: () => typeof store }) => Promise<T>,
    ): Promise<T> => work({ getRepository: () => store }),
  };
  return { ...store, manager };
}

function createRegionsRepo(rows: DistrictLookupRegion[] = []) {
  return { find: jest.fn(async () => rows) };
}

function createService(
  repo: ReturnType<typeof createMemoryRepo> = createMemoryRepo(),
  regions = createRegionsRepo(),
): SignalService {
  return new SignalService(repo as never, regions as never);
}

describe('SignalService persistFromState', () => {
  it('skips empty UNKNOWN claims', async () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'hello',
      sourceId: 'source-1',
    } as RawMessage);
    state.claims.resolved = [
      claim({
        action: ThreatAction.UNKNOWN,
        threatType: ThreatType.UNKNOWN,
        locationMention: {
          text: null,
          start: null,
          end: null,
          role: LocationMentionRole.TARGET,
        },
        location: {
          countryId: null,
          stateId: null,
          communityId: null,
          settlementId: null,
        },
        evidenceText: '',
        locationConfidence: 0,
        threatConfidence: 0,
        relationConfidence: 0,
        totalConfidence: 0,
        reasoningSummary: 'none',
      }),
    ];
    const service = createService();
    await expect(service.persistFromState(state)).resolves.toEqual([]);
  });

  it('does not persist a TARGET claim without a location', async () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'storm warning',
      sourceId: 'source-1',
    } as RawMessage);
    state.claims.resolved = [
      claim({
        locationMention: {
          text: null,
          start: null,
          end: null,
          role: LocationMentionRole.TARGET,
        },
        location: {
          countryId: null,
          stateId: null,
          communityId: null,
          settlementId: null,
        },
      }),
    ];
    const service = createService();
    await expect(service.persistFromState(state)).resolves.toEqual([]);
  });

  it('persists TARGET claims', async () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'high winds over Port Aldin',
      sourceId: 'source-1',
    } as RawMessage);
    state.claims.resolved = [claim()];
    state.message.runId = 'run-1';
    const service = createService();
    const saved = await service.persistFromState(state);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.communityIds).toEqual(['community-1']);
    expect(saved[0]?.locationSource).toBe(ClaimLocationSource.CURRENT);
    expect(saved[0]?.contextRelation).toBe(ClaimContextRelation.NONE);
    expect(saved[0]?.messageUnderstandingRunId).toBe('run-1');
    expect(saved[0]?.forecastFrom).toBeNull();
    expect(saved[0]?.forecastTo).toBeNull();
  });

  it('stores the district of a district claim and of a community claim', async () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Northgate District (Northfield) high winds; Port Aldin',
      sourceId: 'source-1',
    } as RawMessage);
    state.location.resolution = {
      method: 'ALIAS',
      defaultRegionId: null,
      ambiguousCandidates: [],
      selected: [
        {
          aliasId: 'alias-1',
          phrase: 'northgate district',
          kind: 'COLLOQUIAL',
          regionId: 'district-northgate',
          regionCode: 'NORTHFIELD_NORTHGATE_DISTRICT',
        },
      ],
    };
    state.claims.resolved = [
      claim({
        index: 0,
        locationMention: {
          text: 'Northgate District',
          start: 0,
          end: 18,
          role: LocationMentionRole.TARGET,
        },
        location: {
          countryId: null,
          stateId: 'state-northfield',
          communityId: null,
          settlementId: null,
        },
      }),
      claim({ index: 1 }),
    ];
    const regions = {
      find: jest.fn(async () => [
        {
          id: 'district-northgate',
          type: RegionType.DISTRICT,
          parentId: 'state-northfield',
          districtId: null,
        },
        {
          id: 'community-1',
          type: RegionType.COMMUNITY,
          parentId: 'state-1',
          districtId: 'district-port-aldin',
        },
      ]),
    };
    const service = new SignalService(
      createMemoryRepo() as never,
      regions as never,
    );

    const saved = await service.persistFromState(state);

    expect(saved.map((row) => row.districtIds)).toEqual([
      ['district-northgate'],
      ['district-port-aldin'],
    ]);
    expect(regions.find).toHaveBeenCalledTimes(1);
  });

  it('persists movementDirection from the claim', async () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'high winds over Port Aldin from the south',
      sourceId: 'source-1',
    } as RawMessage);
    state.claims.resolved = [
      claim({ movementDirection: MovementDirection.NORTH }),
    ];
    const service = createService();
    const saved = await service.persistFromState(state);
    expect(saved[0]?.movementDirection).toBe(MovementDirection.NORTH);
  });

  it('does not persist VIA claims', async () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'via Highcrag power plant',
      sourceId: 'source-1',
    } as RawMessage);
    state.claims.resolved = [
      claim({
        locationMention: {
          text: 'Highcrag power plant',
          start: 4,
          end: 24,
          role: LocationMentionRole.VIA,
        },
      }),
    ];
    const service = createService();
    await expect(service.persistFromState(state)).resolves.toEqual([]);
  });

  it('does not persist ORIGIN claims', async () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'from Port Aldin',
      sourceId: 'source-1',
    } as RawMessage);
    state.claims.resolved = [
      claim({
        locationMention: {
          text: 'Port Aldin',
          start: 5,
          end: 15,
          role: LocationMentionRole.ORIGIN,
        },
      }),
    ];
    const service = createService();
    await expect(service.persistFromState(state)).resolves.toEqual([]);
  });

  it('does not persist a claim without a role', async () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'high winds over Port Aldin',
      sourceId: 'source-1',
    } as RawMessage);
    const withoutRole = claim();
    delete (withoutRole.locationMention as { role?: LocationMentionRole }).role;
    state.claims.resolved = [withoutRole];
    const service = createService();
    await expect(service.persistFromState(state)).resolves.toEqual([]);
  });

  it('persists only TARGET claims from a TARGET/VIA/ORIGIN mix', async () => {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'from Port Aldin via Seabrook to Havenford',
      sourceId: 'source-1',
    } as RawMessage);
    state.claims.resolved = [
      claim({
        locationMention: {
          text: 'Port Aldin',
          start: 5,
          end: 15,
          role: LocationMentionRole.ORIGIN,
        },
        location: {
          countryId: null,
          stateId: 'state-1',
          communityId: 'community-port-aldin',
          settlementId: null,
        },
      }),
      claim({
        locationMention: {
          text: 'Seabrook',
          start: 20,
          end: 28,
          role: LocationMentionRole.VIA,
        },
        location: {
          countryId: null,
          stateId: 'state-2',
          communityId: 'community-seabrook',
          settlementId: null,
        },
      }),
      claim({
        locationMention: {
          text: 'Havenford',
          start: 32,
          end: 41,
          role: LocationMentionRole.TARGET,
        },
        location: {
          countryId: null,
          stateId: 'state-3',
          communityId: 'community-havenford',
          settlementId: null,
        },
      }),
    ];
    const service = createService();
    const saved = await service.persistFromState(state);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.communityIds).toEqual(['community-havenford']);
  });

  it('clears retraction fields when the same Signal is restored', async () => {
    const repo = createMemoryRepo([
      startSignal({
        retractedAt: new Date('2026-01-01T00:00:00.000Z'),
        retractionReason: SignalRetractionReason.SOURCE_MESSAGE_EDITED,
        claimFingerprint: claimFingerprint(claim()),
        reasoningSummary: 'rule match',
      }),
    ]);
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'high winds over Port Aldin',
      sourceId: 'source-1',
    } as RawMessage);
    state.claims.resolved = [claim()];
    const service = createService(repo);
    const saved = await service.persistFromState(state);
    expect(saved[0]?.retractedAt).toBeNull();
    expect(saved[0]?.retractionReason).toBeNull();
    expect(saved[0]?.reasoningSummary).toBe('rule');
    expect(repo.rows.filter((row) => row.action === ThreatAction.END)).toEqual(
      [],
    );
  });

  it('persists a changed claim as a new Signal without creating END', async () => {
    const repo = createMemoryRepo();
    const service = createService(repo);
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'high winds over Port Aldin',
      sourceId: 'source-1',
    } as RawMessage);
    state.claims.resolved = [claim()];
    await service.persistFromState(state);
    state.claims.resolved = [
      claim({ evidenceText: 'high winds over Port Aldin, updated' }),
    ];
    const saved = await service.persistFromState(state);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.id).not.toBe(repo.rows[0]?.id);
    expect(repo.rows).toHaveLength(2);
    expect(repo.rows.every((row) => row.action === ThreatAction.START)).toBe(
      true,
    );
    const fingerprints = repo.rows.map((row) => row.claimFingerprint);
    expect(new Set(fingerprints).size).toBe(fingerprints.length);
  });

  it('persists claim-linking provenance in the fingerprint', async () => {
    const repo = createMemoryRepo();
    const service = createService(repo);
    const current = claim({
      locationSource: ClaimLocationSource.CURRENT,
      contextRelation: ClaimContextRelation.NONE,
    });
    const reply = claim({
      locationSource: ClaimLocationSource.REPLY,
      contextRelation: ClaimContextRelation.ADDITIONAL_THREAT,
      contextRawMessageId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      replyDepth: 1,
    });
    expect(claimFingerprint(current)).not.toBe(claimFingerprint(reply));
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'high winds over Port Aldin',
      sourceId: 'source-1',
    } as RawMessage);
    state.claims.resolved = [reply];
    const saved = await service.persistFromState(state);
    expect(saved[0]?.locationSource).toBe(ClaimLocationSource.REPLY);
    expect(saved[0]?.contextRelation).toBe(
      ClaimContextRelation.ADDITIONAL_THREAT,
    );
    expect(saved[0]?.contextRawMessageId).toBe(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    );
    expect(saved[0]?.claimFingerprint).toBe(claimFingerprint(reply));
  });

  it('persists INFO countryId, horizon, and mentionedModels', async () => {
    const repo = createMemoryRepo();
    const service = createService(repo);
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Weather service issued an advisory based on the StormTracker-3 model run',
      sourceId: 'source-1',
    } as RawMessage);
    state.claims.resolved = [
      claim({
        kind: SignalKind.INFO,
        action: ThreatAction.UNKNOWN,
        threatType: ThreatType.FLOOD_COASTAL,
        location: {
          countryId: 'country-arcadia',
          stateId: null,
          communityId: null,
          settlementId: null,
        },
        infoHorizon: InfoHorizon.SHORT_LIVED,
        mentionedModels: ['StormTracker-3'],
        evidenceText: 'stormtracker-3 model run',
      }),
    ];
    const saved = await service.persistFromState(state);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.kind).toBe(SignalKind.INFO);
    expect(saved[0]?.countryIds).toEqual(['country-arcadia']);
    expect(saved[0]?.infoHorizon).toBe(InfoHorizon.SHORT_LIVED);
    expect(saved[0]?.mentionedModels).toEqual(['StormTracker-3']);
    expect(saved[0]?.threatType).toBe(ThreatType.FLOOD_COASTAL);
  });

  it('persists INFO SHORT_LIVED forecast as absolute dates from publishedAt', async () => {
    const repo = createMemoryRepo();
    const service = createService(repo);
    const state = new ProcessingState({
      id: 'raw-2',
      text: 'possible storm in 2-3 hours',
      sourceId: 'source-1',
      publishedAt: new Date('2026-09-19T10:00:00.000Z'),
    } as RawMessage);
    state.claims.resolved = [
      claim({
        kind: SignalKind.INFO,
        action: ThreatAction.UNKNOWN,
        threatType: null,
        infoHorizon: InfoHorizon.SHORT_LIVED,
        earliestMinutes: 120,
        latestMinutes: 180,
        evidenceText: 'in 2-3 hours',
      }),
    ];
    const saved = await service.persistFromState(state);
    expect(saved[0]?.kind).toBe(SignalKind.INFO);
    expect(saved[0]?.infoHorizon).toBe(InfoHorizon.SHORT_LIVED);
    expect(saved[0]?.forecastFrom?.toISOString()).toBe(
      '2026-09-19T12:00:00.000Z',
    );
    expect(saved[0]?.forecastTo?.toISOString()).toBe(
      '2026-09-19T13:00:00.000Z',
    );
  });

  it('keeps forecastFrom/forecastTo null for a THREAT even if minutes leak through', async () => {
    const repo = createMemoryRepo();
    const service = createService(repo);
    const state = new ProcessingState({
      id: 'raw-3',
      text: 'flood warning',
      sourceId: 'source-1',
      publishedAt: new Date('2026-09-19T10:00:00.000Z'),
    } as RawMessage);
    state.claims.resolved = [
      claim({
        kind: SignalKind.THREAT,
        threatType: ThreatType.FLOOD,
        earliestMinutes: 120,
        latestMinutes: 180,
      }),
    ];
    const saved = await service.persistFromState(state);
    expect(saved[0]?.kind).toBe(SignalKind.THREAT);
    expect(saved[0]?.forecastFrom).toBeNull();
    expect(saved[0]?.forecastTo).toBeNull();
  });

  it('does not persist a partial LOCAL_RAG claim set', async () => {
    const repo = createMemoryRepo();
    const service = createService(repo);
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Changed course toward Bayside',
      sourceId: 'source-1',
    } as RawMessage);
    state.decision.resolutionMethod = ResolutionMethod.LOCAL_RAG;
    state.claims.resolved = [
      claim(),
      claim({
        index: 1,
        locationMention: {
          text: 'bayside',
          start: 22,
          end: 29,
          role: LocationMentionRole.VIA,
        },
      }),
    ];
    await expect(service.persistFromState(state)).resolves.toEqual([]);
    expect(state.decision.signals).toEqual([]);
    expect(repo.rows).toEqual([]);
  });
});
