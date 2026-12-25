import {
  SeedOrigin,
  SignalKind,
  ThreatAction,
  ThreatDetectionMatchType,
  ThreatType,
} from '../../common/enums';
import { validateThreatDetectionRule } from './threat-detection-rule.validation';

function rule(
  overrides: Partial<Parameters<typeof validateThreatDetectionRule>[0]>,
) {
  return {
    expression: 'gale',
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

describe('validateThreatDetectionRule kind/type combinations', () => {
  it('accepts THREAT with a non-empty threatType', () => {
    expect(
      validateThreatDetectionRule(rule({ threatType: ThreatType.STORM_WIND })),
    ).toBeNull();
  });

  it('rejects THREAT with null threatType', () => {
    expect(validateThreatDetectionRule(rule({ threatType: null }))).toBe(
      'threat_requires_threat_type',
    );
  });

  it('rejects THREAT with undefined threatType', () => {
    expect(validateThreatDetectionRule(rule({ threatType: undefined }))).toBe(
      'threat_requires_threat_type',
    );
  });

  it('accepts INFO with a nullable threatType', () => {
    expect(
      validateThreatDetectionRule(
        rule({ kind: SignalKind.INFO, threatType: null }),
      ),
    ).toBeNull();
    expect(
      validateThreatDetectionRule(
        rule({
          kind: SignalKind.INFO,
          threatType: ThreatType.FLOOD_COASTAL,
        }),
      ),
    ).toBeNull();
  });
});
