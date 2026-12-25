import { z } from 'zod';
import {
  SeedOrigin,
  InfoHorizon,
  SignalKind,
  ThreatAction,
  ThreatDetectionMatchType,
  ThreatScope,
  ThreatType,
} from '../../common/enums';
import { readSeedJson, resolveSeedFile } from '../../database/seed/seed-files';
import { SeedValidationError } from '../../database/seed/seed-validation.error';
import { normalizeAliasPhrase } from '../../geo/location-alias-phrase';
import { ThreatDetectionRuleInput } from './threat-detection-rule.validation';

const THREAT_DETECTION_RULES_SEED_FILE = 'threat-detection-rules.json';

/** A seeded rule; `ruleId` is the stable id from the seed file, not the row id. */
export interface ThreatDetectionRuleSeed extends ThreatDetectionRuleInput {
  ruleId?: string;
}

const ruleSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9.-]+$/),
    expression: z.string().trim().min(1),
    matchType: z.enum(ThreatDetectionMatchType),
    kind: z.enum(SignalKind),
    threatType: z.enum(ThreatType).nullable(),
    action: z.enum(ThreatAction),
    infoHorizon: z.enum(InfoHorizon).optional(),
    scopeHint: z.literal(ThreatScope.COUNTRY).optional(),
    mentionedModels: z.array(z.string().trim().min(1)).max(12).optional(),
    priority: z.number().int(),
    specificity: z.number().int().min(0),
    enabled: z.boolean().optional(),
  })
  .strict();

function parseThreatDetectionRuleSeeds(
  raw: unknown,
): ThreatDetectionRuleSeed[] {
  const parsed = z.array(ruleSchema).safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new SeedValidationError(
      `${THREAT_DETECTION_RULES_SEED_FILE} is invalid at ${issue.path.join('.')}: ${issue.message}`,
    );
  }
  return parsed.data.map((rule) => {
    const seed: ThreatDetectionRuleSeed = {
      ruleId: rule.id,
      expression: rule.expression,
      matchType: rule.matchType,
      kind: rule.kind,
      threatType: rule.threatType,
      action: rule.action,
      infoHorizon: rule.infoHorizon ?? null,
      scopeHint: rule.scopeHint ?? null,
      mentionedModels: rule.mentionedModels ?? [],
      priority: rule.priority,
      specificity: rule.specificity,
      enabled: rule.enabled !== false,
      source: SeedOrigin.SEED,
    };
    seed.normalizedExpression = normalizeSeedExpression(seed);
    return seed;
  });
}

/** The rules of the seed directory; empty when the file is absent. */
export function loadThreatDetectionRuleSeeds(
  customDir?: string,
): ThreatDetectionRuleSeed[] {
  const filePath = resolveSeedFile(THREAT_DETECTION_RULES_SEED_FILE, customDir);
  return filePath ? parseThreatDetectionRuleSeeds(readSeedJson(filePath)) : [];
}

/** EXACT expressions are matched as normalized phrases; REGEX ones as written. */
export function normalizeSeedExpression(seed: {
  expression: string;
  matchType: ThreatDetectionMatchType;
  normalizedExpression?: string | null;
}): string {
  if (seed.normalizedExpression && seed.normalizedExpression.trim()) {
    return seed.normalizedExpression.trim();
  }
  if (seed.matchType === ThreatDetectionMatchType.EXACT) {
    return normalizeAliasPhrase(seed.expression);
  }
  return seed.expression.trim();
}
