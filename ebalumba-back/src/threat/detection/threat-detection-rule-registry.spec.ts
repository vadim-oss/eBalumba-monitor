import { Logger } from '@nestjs/common';
import {
  SeedOrigin,
  SignalKind,
  ThreatAction,
  ThreatDetectionMatchType,
  ThreatType,
} from '../../common/enums';
import {
  compileThreatDetectionRules,
  compileThreatDetectionSnapshot,
  ThreatDetectionRuleCompileError,
} from './threat-detection-rule-compiler';
import { ThreatDetectionRuleRegistry } from './threat-detection-rule-registry.service';
import { extractThreatMentions } from '../../processing/dictionaries/threat-keywords';
import { extractThreatDeterministically } from '../../processing/testing/extract-threat';
import { resetActiveThreatDetectionSnapshot } from './threat-detection-snapshot.store';
import { loadThreatDetectionRuleSeeds } from './threat-detection-rule.loader';
import { ThreatDetectionRule } from '../entities/threat-detection-rule.entity';
import {
  hasCatastrophicBacktracking,
  validateThreatDetectionRule,
} from './threat-detection-rule.validation';

function rule(
  overrides: Partial<ThreatDetectionRule> &
    Pick<ThreatDetectionRule, 'expression' | 'matchType'>,
): ThreatDetectionRule {
  return {
    id: overrides.id ?? 'rule-1',
    normalizedExpression:
      overrides.normalizedExpression ?? overrides.expression,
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

describe('ThreatDetectionRuleRegistry', () => {
  afterEach(() => {
    resetActiveThreatDetectionSnapshot();
    jest.restoreAllMocks();
  });

  it('does not read rules from the database for each message', async () => {
    const rows = loadThreatDetectionRuleSeeds().map((seed, index) =>
      rule({
        id: `seed-${index}`,
        expression: seed.expression,
        normalizedExpression: seed.normalizedExpression ?? seed.expression,
        matchType: seed.matchType,
        kind: seed.kind,
        threatType: seed.threatType,
        action: seed.action,
        priority: seed.priority,
        specificity: seed.specificity,
        source: seed.source,
      }),
    );
    const find = jest.fn(async () => rows);
    const registry = new ThreatDetectionRuleRegistry({ find } as never);
    await registry.reload();
    find.mockClear();
    const snapshot = registry.getSnapshot();
    extractThreatMentions('high winds over Port Aldin', snapshot);
    extractThreatMentions('flash flood in Port Aldin', snapshot);
    expect(find).not.toHaveBeenCalled();
  });

  it('matches EXACT rules with Unicode word boundaries', () => {
    const snapshot = compileThreatDetectionSnapshot([
      {
        expression: 'gustnado',
        matchType: ThreatDetectionMatchType.EXACT,
        kind: SignalKind.THREAT,
        threatType: ThreatType.STORM_TORNADO,
        action: ThreatAction.START,
        priority: 91,
        specificity: 2,
        source: SeedOrigin.SEED,
      },
    ]);
    expect(
      extractThreatMentions('gustnado over Arcadia City', snapshot).map(
        (item) => item.text,
      ),
    ).toEqual(['gustnado']);
    expect(extractThreatMentions('pregustnado', snapshot)).toEqual([]);
    expect(extractThreatMentions('gustnadoes', snapshot)).toEqual([]);
  });

  it('reuses compiled REGEX objects instead of compiling per message', () => {
    const snapshot = compileThreatDetectionSnapshot(
      loadThreatDetectionRuleSeeds(),
    );
    const before = snapshot.regexRules.map((item) => item.pattern);
    extractThreatMentions('high winds over Port Aldin', snapshot);
    extractThreatMentions('flash flood in Port Aldin', snapshot);
    expect(snapshot.regexRules.map((item) => item.pattern)).toEqual(before);
  });

  it('keeps the previous snapshot when reload fails', async () => {
    const rows = [
      rule({
        id: 'ok',
        expression: 'gale',
        matchType: ThreatDetectionMatchType.EXACT,
        threatType: ThreatType.STORM_WIND,
      }),
    ];
    const find = jest
      .fn()
      .mockResolvedValueOnce(rows)
      .mockRejectedValueOnce(new Error('db unavailable'));
    const registry = new ThreatDetectionRuleRegistry({ find } as never);
    const first = await registry.reload();
    const second = await registry.reload();
    expect(second).toBe(first);
    expect(
      extractThreatMentions('gale', registry.getSnapshot()).map(
        (item) => item.threatType,
      ),
    ).toEqual([ThreatType.STORM_WIND]);
  });

  it('keeps the current snapshot when no enabled rule is stored, on the first and a later reload', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const rows = [
      rule({
        id: 'ok',
        expression: 'gale',
        matchType: ThreatDetectionMatchType.EXACT,
        threatType: ThreatType.STORM_WIND,
      }),
    ];
    const find = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce([]);
    const registry = new ThreatDetectionRuleRegistry({ find } as never);
    const before = registry.getSnapshot();

    await expect(registry.reload()).resolves.toBe(before);
    const loaded = await registry.reload();
    await expect(registry.reload()).resolves.toBe(loaded);
    expect(registry.getSnapshot()).toBe(loaded);
  });

  it('rejects REGEX rules with catastrophic backtracking', () => {
    const nested = {
      expression: '(a+)+',
      matchType: ThreatDetectionMatchType.REGEX,
      kind: SignalKind.THREAT,
      threatType: ThreatType.STORM_WIND,
      action: ThreatAction.START,
      priority: 1,
      specificity: 1,
      source: SeedOrigin.SEED,
    };
    expect(validateThreatDetectionRule(nested)).toBe(
      'catastrophic_backtracking',
    );
    const compiled = compileThreatDetectionRules([nested]);
    expect(compiled.errors).toEqual([
      { id: null, code: 'catastrophic_backtracking' },
    ]);
    expect(compiled.snapshot.all).toEqual([]);
    expect(() => compileThreatDetectionSnapshot([nested])).toThrow(
      ThreatDetectionRuleCompileError,
    );
  });

  it('applies priority independently of rule order', () => {
    const low = {
      expression: 'winds',
      matchType: ThreatDetectionMatchType.EXACT,
      kind: SignalKind.THREAT,
      threatType: ThreatType.STORM_WIND,
      action: ThreatAction.START,
      priority: 10,
      specificity: 1,
      source: SeedOrigin.SEED,
    };
    const high = {
      expression: 'wind\\p{L}*',
      matchType: ThreatDetectionMatchType.REGEX,
      kind: SignalKind.THREAT,
      threatType: ThreatType.STORM_TORNADO,
      action: ThreatAction.START,
      priority: 90,
      specificity: 1,
      source: SeedOrigin.SEED,
    };
    const forward = compileThreatDetectionSnapshot([low, high]);
    const reverse = compileThreatDetectionSnapshot([high, low]);
    expect(extractThreatDeterministically('winds', forward)?.threatType).toBe(
      ThreatType.STORM_TORNADO,
    );
    expect(extractThreatDeterministically('winds', reverse)?.threatType).toBe(
      ThreatType.STORM_TORNADO,
    );
  });

  it('does not treat nested quantifiers as a valid REGEX', () => {
    expect(hasCatastrophicBacktracking('(a+)+')).toBe(true);
    expect(hasCatastrophicBacktracking('tornado|twister')).toBe(false);
  });

  it('keeps the previous snapshot when a mixed reload contains an invalid rule', async () => {
    const tornado = rule({
      id: 'ok',
      expression: 'gale',
      matchType: ThreatDetectionMatchType.EXACT,
      threatType: ThreatType.STORM_WIND,
    });
    const flood = rule({
      id: 'ok-2',
      expression: 'flood',
      matchType: ThreatDetectionMatchType.EXACT,
      threatType: ThreatType.FLOOD,
    });
    const invalid = rule({
      id: 'bad-1',
      expression: 'wildfire',
      matchType: ThreatDetectionMatchType.EXACT,
      kind: SignalKind.THREAT,
      threatType: null,
    });
    const find = jest
      .fn()
      .mockResolvedValueOnce([tornado])
      .mockResolvedValueOnce([flood, invalid])
      .mockResolvedValueOnce([tornado, flood]);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const registry = new ThreatDetectionRuleRegistry({ find } as never);
    const first = await registry.reload();
    expect(
      extractThreatMentions('gale', registry.getSnapshot()).map(
        (item) => item.threatType,
      ),
    ).toEqual([ThreatType.STORM_WIND]);

    const second = await registry.reload();
    expect(second).toBe(first);
    expect(
      extractThreatMentions('gale', registry.getSnapshot()).map(
        (item) => item.threatType,
      ),
    ).toEqual([ThreatType.STORM_WIND]);
    expect(extractThreatMentions('flood', registry.getSnapshot())).toEqual([]);
    expect(
      warn.mock.calls.some((args) => {
        const payload = String(args[0]);
        return (
          payload.includes('bad-1') &&
          payload.includes('threat_requires_threat_type')
        );
      }),
    ).toBe(true);

    const third = await registry.reload();
    expect(third).not.toBe(first);
    expect(
      extractThreatMentions('gale', registry.getSnapshot()).map(
        (item) => item.threatType,
      ),
    ).toEqual([ThreatType.STORM_WIND]);
    expect(
      extractThreatMentions('flood', registry.getSnapshot()).map(
        (item) => item.threatType,
      ),
    ).toEqual([ThreatType.FLOOD]);
    warn.mockRestore();
  });
});
