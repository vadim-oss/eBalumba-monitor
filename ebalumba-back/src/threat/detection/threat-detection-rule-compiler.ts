import {
  SeedOrigin,
  InfoHorizon,
  SignalKind,
  ThreatAction,
  ThreatDetectionMatchType,
  ThreatScope,
  ThreatType,
} from '../../common/enums';
import {
  aliasFirstToken,
  findPhraseSpans,
  normalizeAliasPhrase,
} from '../../geo/location-alias-phrase';
import {
  compileThreatDetectionRegex,
  validateThreatDetectionRule,
  type ThreatDetectionRuleInput,
} from './threat-detection-rule.validation';

export interface CompiledThreatDetectionRule {
  id: string | null;
  expression: string;
  normalizedExpression: string;
  matchType: ThreatDetectionMatchType;
  kind: SignalKind;
  threatType: ThreatType | null;
  action: ThreatAction;
  infoHorizon: InfoHorizon | null;
  scopeHint: ThreatScope | null;
  mentionedModels: string[];
  priority: number;
  specificity: number;
  source: SeedOrigin;
  pattern: RegExp | null;
}

export interface CompiledThreatDetectionSnapshot {
  exactByFirstToken: Map<string, CompiledThreatDetectionRule[]>;
  regexRules: CompiledThreatDetectionRule[];
  all: CompiledThreatDetectionRule[];
}

export interface ThreatDetectionRuleCompileErrorItem {
  id: string | null;
  code: string;
}

export class ThreatDetectionRuleCompileError extends Error {
  constructor(readonly errors: ThreatDetectionRuleCompileErrorItem[]) {
    super('threat_detection_rules_invalid');
    this.name = 'ThreatDetectionRuleCompileError';
  }
}

const EMPTY_THREAT_DETECTION_SNAPSHOT: CompiledThreatDetectionSnapshot = {
  exactByFirstToken: new Map(),
  regexRules: [],
  all: [],
};

export function compileThreatDetectionRules(
  rules: ThreatDetectionRuleInput[],
): {
  snapshot: CompiledThreatDetectionSnapshot;
  errors: ThreatDetectionRuleCompileErrorItem[];
} {
  const exactByFirstToken = new Map<string, CompiledThreatDetectionRule[]>();
  const regexRules: CompiledThreatDetectionRule[] = [];
  const all: CompiledThreatDetectionRule[] = [];
  const errors: ThreatDetectionRuleCompileErrorItem[] = [];

  for (const rule of rules) {
    const compiled = compileOneRule(rule);
    if (compiled.skipped) {
      continue;
    }
    if (compiled.error) {
      errors.push(compiled.error);
      continue;
    }
    if (!compiled.rule) {
      continue;
    }
    all.push(compiled.rule);
    if (compiled.rule.matchType === ThreatDetectionMatchType.EXACT) {
      const token = aliasFirstToken(compiled.rule.normalizedExpression);
      if (!token) {
        errors.push({
          id: compiled.rule.id,
          code: 'exact_missing_first_token',
        });
        continue;
      }
      const bucket = exactByFirstToken.get(token) ?? [];
      bucket.push(compiled.rule);
      exactByFirstToken.set(token, bucket);
      continue;
    }
    regexRules.push(compiled.rule);
  }

  if (errors.length > 0) {
    return {
      snapshot: EMPTY_THREAT_DETECTION_SNAPSHOT,
      errors,
    };
  }
  return {
    snapshot: { exactByFirstToken, regexRules, all },
    errors,
  };
}

export function compileThreatDetectionSnapshot(
  rules: ThreatDetectionRuleInput[],
): CompiledThreatDetectionSnapshot {
  const result = compileThreatDetectionRules(rules);
  if (result.errors.length > 0) {
    throw new ThreatDetectionRuleCompileError(result.errors);
  }
  return result.snapshot;
}

function compileOneRule(rule: ThreatDetectionRuleInput): {
  rule: CompiledThreatDetectionRule | null;
  error: ThreatDetectionRuleCompileErrorItem | null;
  skipped: boolean;
} {
  const id = typeof rule.id === 'string' ? rule.id : null;
  if (rule.enabled === false) {
    return { rule: null, error: null, skipped: true };
  }
  const error = validateThreatDetectionRule(rule);
  if (error) {
    return { rule: null, error: { id, code: error }, skipped: false };
  }
  const normalizedExpression =
    rule.matchType === ThreatDetectionMatchType.EXACT
      ? normalizeAliasPhrase(rule.normalizedExpression || rule.expression)
      : (rule.normalizedExpression || rule.expression).trim();
  let pattern: RegExp | null = null;
  if (rule.matchType === ThreatDetectionMatchType.REGEX) {
    try {
      pattern = compileThreatDetectionRegex(rule.expression.trim());
    } catch {
      return {
        rule: null,
        error: { id, code: 'regex_compile_failed' },
        skipped: false,
      };
    }
  }
  return {
    rule: {
      id,
      expression: rule.expression.trim(),
      normalizedExpression,
      matchType: rule.matchType,
      kind: rule.kind,
      threatType: rule.threatType ?? null,
      action: rule.action,
      infoHorizon: rule.infoHorizon ?? null,
      scopeHint: rule.scopeHint ?? null,
      mentionedModels: rule.mentionedModels ?? [],
      priority: rule.priority,
      specificity: rule.specificity,
      source: rule.source,
      pattern,
    },
    error: null,
    skipped: false,
  };
}

export function matchExactRuleSpans(
  text: string,
  rule: CompiledThreatDetectionRule,
): Array<{ start: number; end: number; text: string }> {
  return findPhraseSpans(text, rule.normalizedExpression).map((span) => ({
    start: span.start,
    end: span.end,
    text: text.slice(span.start, span.end),
  }));
}
