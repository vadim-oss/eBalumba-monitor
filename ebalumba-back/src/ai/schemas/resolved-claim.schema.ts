import { z } from 'zod';
import {
  ClaimContextRelation,
  ClaimLocationSource,
  InfoHorizon,
  LocationMentionRole,
  MovementDirection,
  SignalKind,
  ThreatAction,
  ThreatType,
} from '../../common/enums';

import { refineClaimForecastContract } from './claim-forecast.refine';

export const CLAIM_EVIDENCE_MAX_CHARS = 500;
export const CLAIM_REASONING_MAX_CHARS = 500;

export const ClaimLocationMentionSchema = z.object({
  text: z.string().nullable(),
  start: z.number().int().nullable(),
  end: z.number().int().nullable(),
  role: z.nativeEnum(LocationMentionRole),
});

export const ClaimLocationSchema = z.object({
  countryId: z.string().nullable().default(null),
  stateId: z.string().nullable(),
  communityId: z.string().nullable(),
  settlementId: z.string().nullable(),
});

export const ResolvedClaimSchema = z
  .object({
    index: z.number().int().min(0),
    kind: z.nativeEnum(SignalKind),
    action: z.nativeEnum(ThreatAction),
    threatType: z.nativeEnum(ThreatType).nullable(),
    locationMention: ClaimLocationMentionSchema,
    location: ClaimLocationSchema,
    evidenceText: z.string().max(CLAIM_EVIDENCE_MAX_CHARS),
    locationConfidence: z.number().min(0).max(1),
    threatConfidence: z.number().min(0).max(1),
    relationConfidence: z.number().min(0).max(1),
    totalConfidence: z.number().min(0).max(1),
    reasoningSummary: z.string().max(CLAIM_REASONING_MAX_CHARS),
    movementDirection: z.nativeEnum(MovementDirection).nullable().default(null),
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
  })
  .superRefine((value, ctx) => {
    if (value.kind === SignalKind.THREAT && value.threatType === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'SignalKind.THREAT requires threatType',
        path: ['threatType'],
      });
    }
    refineClaimForecastContract(value, ctx);
  });

export type ResolvedClaim = z.infer<typeof ResolvedClaimSchema>;
