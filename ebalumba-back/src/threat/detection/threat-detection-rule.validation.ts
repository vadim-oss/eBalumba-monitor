import {
  SeedOrigin,
  InfoHorizon,
  isInfoHorizon,
  SignalKind,
  ThreatAction,
  ThreatDetectionMatchType,
  ThreatScope,
  ThreatType,
} from '../../common/enums';

const MAX_THREAT_DETECTION_REGEX_LENGTH = 400;
const THREAT_DETECTION_REGEX_FLAGS = 'giu';

export interface ThreatDetectionRuleInput {
  id?: string | null;
  expression: string;
  normalizedExpression?: string | null;
  matchType: ThreatDetectionMatchType;
  kind: SignalKind;
  threatType?: ThreatType | null;
  action: ThreatAction;
  infoHorizon?: InfoHorizon | null;
  scopeHint?: ThreatScope | null;
  mentionedModels?: string[];
  priority: number;
  specificity: number;
  enabled?: boolean;
  source: SeedOrigin;
}

export function threatDetectionRuleKey(
  matchType: ThreatDetectionMatchType,
  normalizedExpression: string,
): string {
  return `${matchType}\0${normalizedExpression}`;
}

export function validateThreatDetectionRule(
  rule: ThreatDetectionRuleInput,
): string | null {
  const expression = rule.expression.trim();
  if (!expression) {
    return 'empty_expression';
  }
  if (rule.matchType === ThreatDetectionMatchType.REGEX) {
    if (expression.length > MAX_THREAT_DETECTION_REGEX_LENGTH) {
      return 'regex_too_long';
    }
    if (hasCatastrophicBacktracking(expression)) {
      return 'catastrophic_backtracking';
    }
    try {
      compileThreatDetectionRegex(expression);
    } catch {
      return 'regex_compile_failed';
    }
  }
  if (rule.kind === SignalKind.THREAT && rule.threatType == null) {
    return 'threat_requires_threat_type';
  }
  if (rule.infoHorizon != null && !isInfoHorizon(rule.infoHorizon)) {
    return 'invalid_info_horizon';
  }
  if (rule.scopeHint != null && rule.scopeHint !== ThreatScope.COUNTRY) {
    return 'invalid_scope_hint';
  }
  return null;
}

export function compileThreatDetectionRegex(expression: string): RegExp {
  return new RegExp(
    `(?<![\\p{L}\\p{N}_])(?:${expression})(?![\\p{L}\\p{N}_])`,
    THREAT_DETECTION_REGEX_FLAGS,
  );
}

export function hasCatastrophicBacktracking(expression: string): boolean {
  if (expression.length > MAX_THREAT_DETECTION_REGEX_LENGTH) {
    return true;
  }
  if (/\([^)]*[+*{][^)]*\)[+*{]/u.test(expression)) {
    return true;
  }
  if (/\[[^\]]*[+*{][^\]]*\][+*{]/u.test(expression)) {
    return true;
  }
  if (/([+*][?]?){4,}/u.test(expression)) {
    return true;
  }
  return false;
}
