import { z } from 'zod';
import {
  MovementDirection,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';

export const TEMPLATE_PLACEHOLDERS = [
  'TARGET',
  'STATE_CONTEXT',
  'THREAT_PHRASE',
  'ACTION_PHRASE',
  'SHELTER_PHRASE',
  'DIRECTION',
  'SPATIAL_REFERENCE',
] as const;

export type TemplatePlaceholder = (typeof TEMPLATE_PLACEHOLDERS)[number];

const PLACEHOLDER_SET = new Set<string>(TEMPLATE_PLACEHOLDERS);

export const PhraseMappingSchema = z
  .object({
    phrases: z.array(z.string().min(1).max(160)).min(1),
    kind: z.nativeEnum(SignalKind),
    threatType: z.nativeEnum(ThreatType),
    action: z.nativeEnum(ThreatAction),
    /** Names of named hazard systems (such as a named storm) the phrases stand for. */
    mentionedModels: z.array(z.string().min(1).max(80)).max(12).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.threatType === ThreatType.UNKNOWN) {
      ctx.addIssue({
        code: 'custom',
        path: ['threatType'],
        message: 'unknown_threat_type_not_finalizable',
      });
    }
    for (let i = 0; i < value.phrases.length; i += 1) {
      if (FORBIDDEN_PATTERN.test(value.phrases[i])) {
        ctx.addIssue({
          code: 'custom',
          path: ['phrases', i],
          message: 'unsafe_phrase_pattern',
        });
      }
    }
  });

export type PhraseMapping = z.infer<typeof PhraseMappingSchema>;

const FORBIDDEN_PATTERN = /\.\*|\[\^|\\s|\\d|\(\?|\{[0-9,]+\}/;

function assertSafeTemplate(
  template: string,
  allowed: readonly TemplatePlaceholder[],
): void {
  if (FORBIDDEN_PATTERN.test(template)) {
    throw new Error('unsafe_template_pattern');
  }
  const allowedSet = new Set<string>(allowed);
  const tokens = tokenizeTemplate(template);
  for (const token of tokens) {
    if (token.kind === 'placeholder' && !allowedSet.has(token.value)) {
      throw new Error(`unsupported_placeholder:${token.value}`);
    }
  }
}

export interface TemplateToken {
  kind: 'literal' | 'placeholder';
  value: string;
}

export function tokenizeTemplate(template: string): TemplateToken[] {
  const tokens: TemplateToken[] = [];
  const re = /\{([A-Z_]+)\}/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(template))) {
    if (match.index > last) {
      tokens.push({
        kind: 'literal',
        value: template.slice(last, match.index),
      });
    }
    const name = match[1];
    if (!PLACEHOLDER_SET.has(name)) {
      throw new Error(`unknown_placeholder:${name}`);
    }
    tokens.push({ kind: 'placeholder', value: name });
    last = match.index + match[0].length;
  }
  if (last < template.length) {
    tokens.push({ kind: 'literal', value: template.slice(last) });
  }
  if (tokens.length === 0) {
    throw new Error('empty_template');
  }
  return tokens;
}

const templateString = z.string().min(1).max(240);

function templatesOf(
  allowed: readonly TemplatePlaceholder[],
): z.ZodType<string[]> {
  return z
    .array(templateString)
    .min(1)
    .superRefine((items, ctx) => {
      for (let i = 0; i < items.length; i += 1) {
        try {
          assertSafeTemplate(items[i], allowed);
        } catch (error) {
          ctx.addIssue({
            code: 'custom',
            path: [i],
            message:
              error instanceof Error ? error.message : 'invalid_template',
          });
        }
      }
    });
}

const HEADER_BODY_PLACEHOLDERS = [
  'TARGET',
  'STATE_CONTEXT',
  'THREAT_PHRASE',
  'ACTION_PHRASE',
  'SHELTER_PHRASE',
] as const;

const HEADER_ITEM_PLACEHOLDERS = [
  'STATE_CONTEXT',
  'TARGET',
  'THREAT_PHRASE',
  'DIRECTION',
  'ACTION_PHRASE',
  'SHELTER_PHRASE',
] as const;

const ROUTE_PLACEHOLDERS = [
  'THREAT_PHRASE',
  'DIRECTION',
  'SPATIAL_REFERENCE',
  'TARGET',
  'ACTION_PHRASE',
] as const;

const COMPACT_PLACEHOLDERS = [
  'THREAT_PHRASE',
  'TARGET',
  'ACTION_PHRASE',
  'SHELTER_PHRASE',
] as const;

export const DirectionPhraseSchema = z
  .object({
    phrases: z.array(z.string().min(1).max(80)).min(1),
    direction: z.nativeEnum(MovementDirection),
  })
  .strict();

const directionPhrasesField = z.array(DirectionPhraseSchema).default([]);

export const HeaderBodyConfigSchema = z
  .object({
    headerTemplates: templatesOf(HEADER_BODY_PLACEHOLDERS),
    bodyTemplates: templatesOf(HEADER_BODY_PLACEHOLDERS),
    shelterPhrases: z.array(z.string().min(1).max(160)).default([]),
    threatPhrases: z.array(PhraseMappingSchema).default([]),
    actionPhrases: z.array(PhraseMappingSchema).default([]),
    directionPhrases: directionPhrasesField,
    defaultAction: z.nativeEnum(ThreatAction).optional(),
  })
  .strict();

export const HeaderItemListConfigSchema = z
  .object({
    headerTemplates: templatesOf(HEADER_ITEM_PLACEHOLDERS),
    itemTemplates: templatesOf(HEADER_ITEM_PLACEHOLDERS),
    shelterPhrases: z.array(z.string().min(1).max(160)).default([]),
    threatPhrases: z.array(PhraseMappingSchema).default([]),
    actionPhrases: z.array(PhraseMappingSchema).default([]),
    directionPhrases: directionPhrasesField,
    defaultAction: z.nativeEnum(ThreatAction).optional(),
    requireHeaderState: z.boolean().default(true),
    targetMustBelongToHeaderState: z.boolean().default(true),
  })
  .strict();

export const RouteListConfigSchema = z
  .object({
    lineTemplates: templatesOf(ROUTE_PLACEHOLDERS),
    shelterPhrases: z.array(z.string().min(1).max(160)).default([]),
    threatPhrases: z.array(PhraseMappingSchema).default([]),
    actionPhrases: z.array(PhraseMappingSchema).default([]),
    directionPhrases: directionPhrasesField,
    defaultAction: z.nativeEnum(ThreatAction).optional(),
  })
  .strict();

export const CompactTargetConfigSchema = z
  .object({
    templates: templatesOf(COMPACT_PLACEHOLDERS),
    shelterPhrases: z.array(z.string().min(1).max(160)).default([]),
    threatPhrases: z.array(PhraseMappingSchema).default([]),
    actionPhrases: z.array(PhraseMappingSchema).default([]),
    directionPhrases: directionPhrasesField,
    defaultAction: z.nativeEnum(ThreatAction).optional(),
  })
  .strict();

/** Official alert relay: status phrases, optional tails, list bullets. */
export const OfficialAlertRelayConfigSchema = z
  .object({
    statusPhrases: z.array(z.string().min(1).max(160)).min(1),
    tailPhrases: z.array(z.string().min(1).max(160)).default([]),
    bulletMarkers: z.array(z.string().min(1).max(4)).default(['•']),
    reason: z.string().min(1).max(64).default('official_alert_relay'),
  })
  .strict();

function configSchemaFor(parserKey: string): z.ZodTypeAny | null {
  switch (parserKey) {
    case 'header_body':
      return HeaderBodyConfigSchema;
    case 'header_item_list':
      return HeaderItemListConfigSchema;
    case 'route_list':
      return RouteListConfigSchema;
    case 'official_alert_relay':
      return OfficialAlertRelayConfigSchema;
    case 'compact_target':
      return CompactTargetConfigSchema;
    default:
      return null;
  }
}

export function validateParserConfig(
  parserKey: string,
  config: unknown,
): { ok: true; config: unknown } | { ok: false; reason: string } {
  const schema = configSchemaFor(parserKey);
  if (!schema) {
    return { ok: false, reason: 'unknown_parser' };
  }
  const parsed = schema.safeParse(config);
  if (!parsed.success) {
    return { ok: false, reason: 'invalid_parser_config' };
  }
  return { ok: true, config: parsed.data };
}
