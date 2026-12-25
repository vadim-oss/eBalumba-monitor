import { z } from 'zod';
import { MovementDirection, ThreatType } from '../../common/enums';

export const StructureHintLocationSchema = z.object({
  start: z.number().int(),
  end: z.number().int(),
  text: z.string(),
  role: z.string(),
  regionId: z.string().nullable(),
  ambiguous: z.boolean(),
});

export const StructureHintThreatSchema = z.object({
  threatType: z.nativeEnum(ThreatType).nullable(),
  start: z.number().int(),
  end: z.number().int(),
  text: z.string(),
});

export const StructureHintsSchema = z.object({
  contractCode: z.string(),
  contractVersion: z.string(),
  configHash: z.string().nullable(),
  parserKey: z.string(),
  parserVersion: z.string().nullable(),
  matched: z.literal(true),
  deterministicFinalizable: z.boolean(),
  sections: z.array(
    z.object({
      kind: z.string(),
      start: z.number().int(),
      end: z.number().int(),
      text: z.string(),
    }),
  ),
  threatMentions: z.array(StructureHintThreatSchema),
  locations: z.array(StructureHintLocationSchema),
  directions: z.array(z.nativeEnum(MovementDirection)),
  unconsumedTextLength: z.number().int().nonnegative(),
  diagnostics: z.array(z.string()).max(32),
});

export type StructureHints = z.infer<typeof StructureHintsSchema>;

export function parseStructureHints(value: unknown): StructureHints | null {
  const parsed = StructureHintsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
