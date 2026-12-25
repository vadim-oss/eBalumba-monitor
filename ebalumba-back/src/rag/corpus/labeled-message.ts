import { z } from 'zod';
import {
  ClaimContextRelation,
  ClaimLocationSource,
  InfoHorizon,
  MessageClass,
  MessageDecision,
  MovementDirection,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import {
  NICKNAME_FAMILY_ROLES,
  NICKNAME_GOLDEN_FAMILY_ID,
} from '../dataset/golden-families';

/** Split values of the labeled-message file. */
export const CORPUS_SPLITS = ['TRAIN', 'GOLDEN_HOLDOUT'] as const;
export type CorpusSplit = (typeof CORPUS_SPLITS)[number];

const regionCode = z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'region_code');
const rowId = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'row_id');

/**
 * One labeled claim, written the way a reviewer (or the claim-linking model)
 * states it: the region by seed code and the mention text it was read from.
 * The bootstrap links it against the message's real extraction, so the stored
 * claim is the `ResolvedClaim` live claim linking would build from it. A claim
 * always targets its region: VIA and ORIGIN mentions are context, never a
 * claim location (live linking refuses them the same way).
 */
export const LabeledClaimSchema = z
  .object({
    kind: z.nativeEnum(SignalKind),
    action: z.nativeEnum(ThreatAction),
    threatType: z.nativeEnum(ThreatType).nullable().default(null),
    region: regionCode,
    mention: z.string().min(1).nullable().default(null),
    locationSource: z
      .nativeEnum(ClaimLocationSource)
      .default(ClaimLocationSource.CURRENT),
    contextRelation: z
      .nativeEnum(ClaimContextRelation)
      .default(ClaimContextRelation.NONE),
    /** Reply ancestor the location comes from (1 = the replied message). */
    replyDepth: z.number().int().min(1).nullable().default(null),
    movementDirection: z.nativeEnum(MovementDirection).nullable().default(null),
    infoHorizon: z.nativeEnum(InfoHorizon).nullable().default(null),
    earliestMinutes: z.number().int().nonnegative().nullable().default(null),
    latestMinutes: z.number().int().nonnegative().nullable().default(null),
  })
  .strict();

export const MessageLabelSchema = z
  .object({
    messageDecision: z.nativeEnum(MessageDecision),
    messageClass: z.nativeEnum(MessageClass),
    claims: z.array(LabeledClaimSchema),
  })
  .strict();

export const LabeledMessageSchema = z
  .object({
    id: rowId,
    sourceExternalId: z.string().min(1),
    text: z.string().min(1).max(2000),
    publishedAt: z.string().datetime(),
    replyTo: rowId.nullable().default(null),
    label: MessageLabelSchema,
    split: z.enum(CORPUS_SPLITS),
    cluster: rowId,
    /** Golden families measured as a group (see golden-families.ts). */
    family: z.literal(NICKNAME_GOLDEN_FAMILY_ID).optional(),
    familyRole: z.enum(NICKNAME_FAMILY_ROLES).optional(),
  })
  .strict();

export type LabeledClaim = z.infer<typeof LabeledClaimSchema>;
export type MessageLabel = z.infer<typeof MessageLabelSchema>;
export type LabeledMessage = z.infer<typeof LabeledMessageSchema>;

/** A problem with one row (or the file), reported with its line number. */
export interface CorpusRowProblem {
  line: number | null;
  id: string | null;
  reason: string;
}

/**
 * Parses the labeled-message JSONL. Blank lines are skipped; every line that
 * is not valid JSON or does not match the schema is reported, and duplicate
 * ids are refused. Never throws on bad input.
 */
export function parseLabeledMessages(text: string): {
  rows: Array<LabeledMessage & { line: number }>;
  problems: CorpusRowProblem[];
} {
  const rows: Array<LabeledMessage & { line: number }> = [];
  const problems: CorpusRowProblem[] = [];
  const seen = new Set<string>();
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1;
    // trim() also drops a byte order mark.
    const content = raw.trim();
    if (!content) {
      return;
    }
    const parsed = parseLine(content);
    if ('reason' in parsed) {
      problems.push({ line, id: parsed.id, reason: parsed.reason });
      return;
    }
    if (seen.has(parsed.row.id)) {
      problems.push({ line, id: parsed.row.id, reason: 'duplicate_id' });
      return;
    }
    seen.add(parsed.row.id);
    rows.push({ ...parsed.row, line });
  });
  return { rows, problems };
}

function parseLine(
  content: string,
): { row: LabeledMessage } | { id: string | null; reason: string } {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    return { id: null, reason: 'invalid_json' };
  }
  const parsed = LabeledMessageSchema.safeParse(json);
  if (parsed.success) {
    return { row: parsed.data };
  }
  const id =
    json && typeof json === 'object' && 'id' in json ? String(json.id) : null;
  const issue = parsed.error.issues[0];
  return {
    id,
    reason:
      `schema: ${issue?.path.join('.') || '(row)'} ${issue?.message ?? ''}`.trim(),
  };
}
