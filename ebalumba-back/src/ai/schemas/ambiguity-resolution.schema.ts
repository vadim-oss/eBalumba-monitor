import { z } from 'zod';

export const AMBIGUITY_RESPONSE_SCHEMA_VERSION = '2';
export const AMBIGUITY_EVIDENCE_MAX_CHARS = 500;

export const AmbiguityAgentResponseSchema = z.object({
  decision: z.enum(['selected', 'unresolved']),
  regionId: z.string().nullable(),
  evidence: z
    .string()
    .trim()
    .min(1)
    .max(AMBIGUITY_EVIDENCE_MAX_CHARS)
    .describe(
      'Short debug explanation of the geographic signals used. May state that the choice is heuristic.',
    ),
});

export const AmbiguityAgentResponseSchemaWithoutEvidence =
  AmbiguityAgentResponseSchema.omit({ evidence: true }).extend({
    evidence: z.string().max(AMBIGUITY_EVIDENCE_MAX_CHARS).optional(),
  });

export const AmbiguityAgentDecisionSchema = z.object({
  decision: z.enum(['selected', 'unresolved']),
  regionId: z.string().nullable(),
  evidence: z.string().trim().max(AMBIGUITY_EVIDENCE_MAX_CHARS).optional(),
});

export type AmbiguityAgentResponse = z.infer<
  typeof AmbiguityAgentResponseSchema
>;
