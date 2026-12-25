import {
  SeedOrigin,
  SignalKind,
  ThreatAction,
  ThreatDetectionMatchType,
  ThreatType,
} from '../../common/enums';
import { ThreatDetectionRule } from '../../threat/entities/threat-detection-rule.entity';
import {
  ThreatDetectionRuleSyncError,
  ThreatDetectionRuleSyncService,
} from './threat-detection-rule-sync.service';
import { ThreatDetectionRuleSeed } from '../../threat/detection/threat-detection-rule.loader';
import { resolveSeedDir } from './seed-files';

function rule(overrides: Partial<ThreatDetectionRule>): ThreatDetectionRule {
  return {
    id: 'rule-1',
    expression: 'high winds',
    normalizedExpression: 'high winds',
    matchType: ThreatDetectionMatchType.EXACT,
    kind: SignalKind.THREAT,
    threatType: ThreatType.STORM_WIND,
    action: ThreatAction.START,
    infoHorizon: null,
    scopeHint: null,
    mentionedModels: [],
    priority: 50,
    specificity: 1,
    enabled: true,
    source: SeedOrigin.SEED,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function seed(
  overrides: Partial<ThreatDetectionRuleSeed> &
    Pick<ThreatDetectionRuleSeed, 'expression'>,
): ThreatDetectionRuleSeed {
  return {
    matchType: ThreatDetectionMatchType.EXACT,
    kind: SignalKind.THREAT,
    threatType: ThreatType.STORM_WIND,
    action: ThreatAction.START,
    priority: 50,
    specificity: 1,
    source: SeedOrigin.SEED,
    ...overrides,
  };
}

function createService(existing: ThreatDetectionRule[] = []) {
  const rows = new Map(existing.map((item) => [item.id, { ...item }]));
  let seq = rows.size + 1;
  const rulesRepo = {
    find: jest.fn(async () => [...rows.values()]),
    create: jest.fn((value: Partial<ThreatDetectionRule>) => ({
      id: value.id ?? `rule-${seq++}`,
      ...value,
    })),
    save: jest.fn(
      async (value: ThreatDetectionRule | ThreatDetectionRule[]) => {
        const items = Array.isArray(value) ? value : [value];
        const saved: ThreatDetectionRule[] = [];
        for (const item of items) {
          const id = item.id ?? `rule-${seq++}`;
          const next = { ...item, id };
          rows.set(id, next);
          saved.push(next);
        }
        return Array.isArray(value) ? saved : saved[0];
      },
    ),
    delete: jest.fn(async (ids: string[]) => {
      for (const id of ids) {
        rows.delete(id);
      }
    }),
  };
  const registry = { reload: jest.fn(async () => undefined) };
  const dataSource = {
    transaction: jest.fn(
      async (
        work: (manager: {
          getRepository: (entity: unknown) => unknown;
        }) => unknown,
      ) =>
        work({
          getRepository: () => rulesRepo,
        }),
    ),
  };
  const service = new ThreatDetectionRuleSyncService(
    registry as never,
    dataSource as never,
  );
  return { service, rows, registry, rulesRepo };
}

describe('ThreatDetectionRuleSyncService', () => {
  it('is idempotent on a second sync', async () => {
    const { service } = createService();
    const seeds = {
      seeds: [seed({ expression: 'high winds' })],
    };
    const first = await service.sync(seeds);
    const second = await service.sync(seeds);
    expect(first.inserted).toBe(1);
    expect(second.inserted).toBe(0);
    expect(second.updated).toBe(0);
    expect(second.unchanged).toBe(1);
  });

  it('disables a rule absent from the seed and counts it disabled', async () => {
    const { service, rows, rulesRepo } = createService([
      rule({
        id: 'stale',
        expression: 'old wording',
        normalizedExpression: 'old wording',
        source: SeedOrigin.SEED,
      }),
    ]);
    const stats = await service.sync({
      seeds: [seed({ expression: 'high winds' })],
    });
    expect(stats).toMatchObject({
      inserted: 1,
      updated: 0,
      unchanged: 0,
      disabled: 1,
    });
    expect(rulesRepo.delete).not.toHaveBeenCalled();
    expect(
      [...rows.values()].map((item) => [item.expression, item.enabled]).sort(),
    ).toEqual([
      ['high winds', true],
      ['old wording', false],
    ]);

    const again = await service.sync({
      seeds: [seed({ expression: 'high winds' })],
    });
    expect(again).toMatchObject({ unchanged: 2, disabled: 0 });
  });

  it('does not insert, update, or delete when a seed rule is invalid', async () => {
    const { service, rows, rulesRepo } = createService([
      rule({
        id: 'existing',
        expression: 'high winds',
        normalizedExpression: 'high winds',
      }),
    ]);
    await expect(
      service.sync({
        seeds: [
          seed({ expression: 'high winds' }),
          seed({
            expression: 'wildfire',
            kind: SignalKind.THREAT,
            threatType: null,
          }),
        ],
      }),
    ).rejects.toBeInstanceOf(ThreatDetectionRuleSyncError);
    expect([...rows.values()].map((item) => item.expression)).toEqual([
      'high winds',
    ]);
    expect(rulesRepo.save).not.toHaveBeenCalled();
    expect(rulesRepo.delete).not.toHaveBeenCalled();
  });

  it('syncs the seeded rules file', async () => {
    const { service, rulesRepo } = createService();
    const stats = await service.sync({ seedDir: resolveSeedDir() });
    expect(stats.inserted).toBeGreaterThan(50);
    expect(rulesRepo.delete).not.toHaveBeenCalled();
  });
});
