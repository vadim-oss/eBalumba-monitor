import { z } from 'zod';
import {
  ClaimContextRelation,
  ClaimLocationSource,
  InfoHorizon,
  LocationMentionRole,
  MessageClass,
  MessageDecision,
  MovementDirection,
  SignalKind,
  ThreatAction,
  ThreatType,
  UnknownSemanticRole,
} from '../../common/enums';
import {
  CLAIM_EVIDENCE_MAX_CHARS,
  CLAIM_REASONING_MAX_CHARS,
} from './resolved-claim.schema';
import { refineClaimForecastContract } from './claim-forecast.refine';

export const CLAIM_LINKING_SCHEMA_VERSION = '7';

export const UNKNOWN_MENTION_MIN_CHARS = 2;
export const UNKNOWN_MENTION_MAX_CHARS = 80;

const EvidenceTextSchema = z.string().max(CLAIM_EVIDENCE_MAX_CHARS);

export const UnknownMentionFieldsSchema = z.object({
  text: z.string().min(1).max(UNKNOWN_MENTION_MAX_CHARS),
  normalizedText: z.string().min(1).max(UNKNOWN_MENTION_MAX_CHARS).optional(),
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
  semanticRole: z.nativeEnum(UnknownSemanticRole),
  predictedThreatType: z.nativeEnum(ThreatType).nullable().optional(),
  confidence: z.number().min(0).max(1),
  evidence: EvidenceTextSchema,
});

const UnknownMentionFieldsWithoutEvidenceSchema =
  UnknownMentionFieldsSchema.extend({
    evidence: EvidenceTextSchema.optional(),
  });

export const LinkedClaimItemFieldsSchema = z.object({
  kind: z.nativeEnum(SignalKind),
  action: z.nativeEnum(ThreatAction),
  threatType: z.nativeEnum(ThreatType).nullable(),
  locationMentionText: z.string().nullable(),
  regionId: z.string().nullable(),
  evidenceText: EvidenceTextSchema,
  relationConfidence: z.number().min(0).max(1),
  reasoningSummary: z.string().max(CLAIM_REASONING_MAX_CHARS),
  unresolved: z.boolean(),
  locationRole: z.nativeEnum(LocationMentionRole).optional(),
  movementDirection: z.nativeEnum(MovementDirection).nullable().optional(),
  locationSource: z
    .nativeEnum(ClaimLocationSource)
    .default(ClaimLocationSource.CURRENT),
  contextRelation: z
    .nativeEnum(ClaimContextRelation)
    .default(ClaimContextRelation.NONE),
  replyDepth: z.number().int().min(1).nullable().optional(),
  contextRawMessageId: z.string().min(1).nullable().optional(),
  infoHorizon: z.nativeEnum(InfoHorizon).nullable().optional(),
  earliestMinutes: z.number().int().nonnegative().nullable().optional(),
  latestMinutes: z.number().int().nonnegative().nullable().optional(),
  mentionedModels: z.array(z.string().min(1).max(80)).max(12).default([]),
});

const LinkedClaimItemFieldsWithoutEvidenceSchema =
  LinkedClaimItemFieldsSchema.extend({
    evidenceText: EvidenceTextSchema.optional(),
  });

export const LinkedClaimItemSchema = LinkedClaimItemFieldsSchema.superRefine(
  (value, ctx) => {
    if (value.kind === SignalKind.THREAT && value.threatType === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'SignalKind.THREAT requires threatType',
        path: ['threatType'],
      });
    }
    refineClaimForecastContract(value, ctx);
  },
);

export const ClaimLinkingResponseSchema = z.object({
  decision: z.nativeEnum(MessageDecision),
  messageClass: z.nativeEnum(MessageClass),
  decisionConfidence: z.number().min(0).max(1),
  claims: z.array(LinkedClaimItemFieldsSchema),
  unknownMentions: z.array(UnknownMentionFieldsSchema),
  evidence: EvidenceTextSchema,
});

/**
 * The response contract with `AI_INCLUDE_EVIDENCE_IN_RESPONSE_ENABLED=false`:
 * the model may leave out the message evidence, every claim's evidenceText
 * and every unknown mention's evidence. `normalizeClaimLinkingResponse`
 * fills the missing fields with '' so the rest of the pipeline sees one
 * shape.
 */
export const ClaimLinkingResponseSchemaWithoutEvidence =
  ClaimLinkingResponseSchema.extend({
    claims: z.array(LinkedClaimItemFieldsWithoutEvidenceSchema),
    unknownMentions: z.array(UnknownMentionFieldsWithoutEvidenceSchema),
    evidence: EvidenceTextSchema.optional(),
  });

export type LinkedClaimItem = z.infer<typeof LinkedClaimItemSchema>;
export type ClaimLinkingResponse = z.infer<typeof ClaimLinkingResponseSchema>;
export type UnknownMentionFields = z.infer<typeof UnknownMentionFieldsSchema>;

/**
 * Fills the evidence fields the evidence-free contract may leave out with ''
 * so the pipeline sees one shape. `value` was already validated against the
 * prompt's response schema by the invocation layer.
 */
export function normalizeClaimLinkingResponse(
  value: z.infer<typeof ClaimLinkingResponseSchemaWithoutEvidence>,
): ClaimLinkingResponse {
  return {
    ...value,
    claims: value.claims.map((item) => ({
      ...item,
      evidenceText: item.evidenceText ?? '',
    })),
    unknownMentions: value.unknownMentions.map((item) => ({
      ...item,
      evidence: item.evidence ?? '',
    })),
    evidence: value.evidence ?? '',
  };
}
