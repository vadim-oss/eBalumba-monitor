import type { z } from 'zod';
import {
  MovementDirection,
  ThreatAction,
  ThreatType,
} from '../../../common/enums';
import type { ResolvedClaim } from '../../../ai/schemas/resolved-claim.schema';
import type { LocationMentionOccurrence } from '../../claims/location-mentions';
import type {
  StructureParseResult,
  StructureParser,
  StructureParserInput,
} from '../structure-parse.types';
import {
  matchTemplate,
  phraseKind,
  type DirectionPhraseMapping,
  type MatchContext,
  type SlotCapture,
  type TemplateMatch,
} from '../template-match';
import type { PhraseMapping } from '../parser-config.schema';
import {
  claimFromTargetSlot,
  directionsFromSlots,
  firstSlot,
  locationsFromSlots,
  threatsFromSlots,
  unmatchedResult,
  versionsCompatible,
  type TextSpan,
} from '../engine-helpers';

/** Config fields shared by every template-driven engine. */
export interface TemplateEngineConfig {
  threatPhrases: PhraseMapping[];
  actionPhrases: PhraseMapping[];
  shelterPhrases: string[];
  directionPhrases: DirectionPhraseMapping[];
  defaultAction?: ThreatAction;
}

export type EngineConfigParse<T> =
  { ok: true; config: T } | { ok: false; result: StructureParseResult };

/** Checks version compatibility and validates the engine config. */
export function parseEngineConfig<T>(
  engine: Pick<StructureParser, 'version' | 'supportedOutputSchemaVersions'>,
  input: StructureParserInput,
  schema: z.ZodType<T>,
): EngineConfigParse<T> {
  if (
    !versionsCompatible(
      engine.version,
      engine.supportedOutputSchemaVersions,
      input.parserVersion,
      input.outputSchemaVersion,
    )
  ) {
    return {
      ok: false,
      result: unmatchedResult('incompatible_parser_version'),
    };
  }
  const parsed = schema.safeParse(input.config);
  if (!parsed.success) {
    return { ok: false, result: unmatchedResult('invalid_parser_config') };
  }
  return { ok: true, config: parsed.data };
}

export function templateContextOf(
  input: StructureParserInput,
  config: TemplateEngineConfig,
): MatchContext {
  return {
    mentions: input.locationMentions,
    threatPhrases: config.threatPhrases,
    actionPhrases: config.actionPhrases,
    shelterPhrases: config.shelterPhrases,
    directionPhrases: config.directionPhrases,
  };
}

/** The first template that matches the span, in config order. */
export function firstTemplateMatch(
  text: string,
  span: TextSpan,
  templates: readonly string[],
  ctx: MatchContext,
): TemplateMatch | null {
  for (const template of templates) {
    const match = matchTemplate(text, span.start, span.end, template, ctx);
    if (match != null) {
      return match;
    }
  }
  return null;
}

export type MappedThreat = NonNullable<ReturnType<typeof phraseKind>>;

/** Threat kind of a match from its threat phrase, else its action phrase. */
export function mappedThreatOf(
  match: TemplateMatch,
  defaultAction: ThreatAction | undefined,
): MappedThreat | null {
  const threatSlot =
    firstSlot(match, 'THREAT_PHRASE') ?? firstSlot(match, 'ACTION_PHRASE');
  return phraseKind(threatSlot?.phrase, defaultAction);
}

/** True when the target is resolved and the mapped threat has a known type. */
export function isCompleteTarget(
  target: LocationMentionOccurrence | undefined,
  mapped: MappedThreat | null,
): boolean {
  return (
    Boolean(target?.resolvedHit) &&
    mapped != null &&
    mapped.threatType !== ThreatType.UNKNOWN
  );
}

/** A claim for a resolved target and a known threat type; null otherwise. */
export function completeTargetClaim(
  target: LocationMentionOccurrence | undefined,
  mapped: MappedThreat | null,
  claim: {
    index: number;
    evidenceText: string;
    movementDirection: MovementDirection | null;
    summary: string;
  },
): ResolvedClaim | null {
  if (!target || !mapped?.threatType || !isCompleteTarget(target, mapped)) {
    return null;
  }
  return claimFromTargetSlot({
    ...claim,
    target,
    threatType: mapped.threatType,
    kind: mapped.kind,
    action: mapped.action,
    mentionedModels: mapped.mentionedModels,
  });
}

export function slotsOf(matches: TemplateMatch[]): SlotCapture[] {
  return matches.flatMap((match) => match.slots);
}

/** Threat mentions, locations and directions captured by the slots. */
export function slotSummary(
  slots: SlotCapture[],
): Pick<StructureParseResult, 'threatMentions' | 'locations' | 'directions'> {
  return {
    threatMentions: threatsFromSlots(slots),
    locations: locationsFromSlots(slots),
    directions: directionsFromSlots(slots),
  };
}
