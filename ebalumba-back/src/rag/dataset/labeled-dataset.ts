import { readFile, writeFile } from 'fs/promises';
import { join } from 'path';
import { z } from 'zod';
import { ResolvedClaimSchema } from '../../ai/schemas/resolved-claim.schema';
import {
  ClaimLocationSource,
  RagDatasetQuality,
  RegionType,
} from '../../common/enums';
import { readJsonl } from './jsonl-stream';

/**
 * On-disk shape of a labeled dataset, shared by import, evaluation and
 * revalidation:
 *
 * - `manifest.json`: dataset identity (`datasetVersion` + `sourceDumpHash`),
 *   the embedding space the rows were embedded in, whether the labels were
 *   reviewed, and optionally the gate config the evaluation should use. A
 *   `schemaVersion` names the format of the rows; only
 *   `LABELED_DATASET_SCHEMA_VERSION` is readable.
 * - `messages.jsonl`: one fully labeled row per line: text, resolved claims,
 *   message-level label, quality (`SILVER`, `VERIFIED`, `GOLDEN_HOLDOUT`),
 *   split, cluster id and, for embedded rows, the embedding together with the
 *   canonical context it was computed from.
 *
 * Both files are parsed with the schemas below when read: the manifest knows
 * exactly its documented fields, a row must carry the fields the evaluators
 * read in the types they read them, and any other row field is kept as it is
 * (the format is open for the capture-side fields the rows also store).
 * Readers never modify the rows; only the import records the corpus revision
 * it produced in the manifest.
 */
export const LABELED_DATASET_MANIFEST = 'manifest.json';
export const LABELED_DATASET_ROWS = 'messages.jsonl';
export const LABELED_DATASET_SCHEMA_VERSION = '7';

const LabeledDatasetGateConfigSchema = z
  .object({
    similarityThreshold: z.number(),
    minVerifiedNeighbors: z.number(),
    minSkeletonAgreement: z.number(),
    topK: z.number(),
    ignoreSimilarityThreshold: z.number().optional(),
    ignoreMinVerifiedNeighbors: z.number().optional(),
    ignoreMinClassAgreement: z.number().optional(),
  })
  .strict();

export const LabeledDatasetManifestSchema = z
  .object({
    datasetVersion: z.string(),
    sourceDumpHash: z.string(),
    schemaVersion: z.literal(LABELED_DATASET_SCHEMA_VERSION).optional(),
    embeddingProvider: z.string().optional(),
    embeddingModel: z.string().optional(),
    embeddingRevision: z.string().optional(),
    embeddingDimensions: z.number().int().positive().nullable().optional(),
    contextRepresentationVersion: z.string().nullable().optional(),
    canonicalizerVersion: z.string().nullable().optional(),
    reviewed: z.boolean(),
    createdAt: z.string().optional(),
    corpusRevision: z.number().int().nullable().optional(),
    gateConfig: LabeledDatasetGateConfigSchema.nullable().optional(),
  })
  .strict();

export type LabeledDatasetManifest = z.infer<
  typeof LabeledDatasetManifestSchema
>;

const optionalText = z.string().nullable().optional();
const unknownMention = z.object({ text: z.string().optional() }).passthrough();
const regionTypeField = z.nativeEnum(RegionType).nullable().optional();

/** `LocationPlaceholderMeta` as a stored row carries it. */
const LocationPlaceholderMetaSchema = z.object({
  regionId: z.string().nullable(),
  unresolved: z.boolean().optional(),
  candidateGroup: z
    .array(z.object({ regionId: z.string(), regionType: z.string() }))
    .optional(),
  provenance: z.nativeEnum(ClaimLocationSource).optional(),
  mentionText: optionalText,
  start: z.number().int().nullable().optional(),
  end: z.number().int().nullable().optional(),
  rawMessageId: optionalText,
  replyRawMessageId: optionalText,
  replyDepth: z.number().int().nullable().optional(),
  occurrences: z
    .array(
      z.object({
        mentionText: z.string().nullable(),
        start: z.number().int().nullable(),
        end: z.number().int().nullable(),
        provenance: z.nativeEnum(ClaimLocationSource),
        rawMessageId: z.string().nullable(),
        replyDepth: z.number().int().nullable(),
      }),
    )
    .optional(),
  regionType: regionTypeField,
  stateGroup: z.number().int().nullable().optional(),
  typeOrdinal: z.number().int().nullable().optional(),
  stateAncestorId: optionalText,
  ancestors: z
    .array(z.object({ id: z.string(), type: z.nativeEnum(RegionType) }))
    .optional(),
  ancestorIds: z.array(z.string()).optional(),
});

/**
 * The fields the import and the evaluators read from a row, typed; every
 * other field passes through unchanged.
 */
export const LabeledDatasetRowSchema = z
  .object({
    id: z.string(),
    quality: z.nativeEnum(RagDatasetQuality).optional(),
    split: optionalText,
    clusterId: optionalText,
    reviewed: z.boolean().optional(),
    sourceId: optionalText,
    externalMessageId: optionalText,
    replyToExternalMessageId: optionalText,
    text: optionalText,
    normalizedText: optionalText,
    canonicalText: optionalText,
    contextRepresentation: optionalText,
    embedding: z.array(z.number()).optional(),
    resolvedClaims: z.array(ResolvedClaimSchema).optional(),
    messageDecision: z.string().nullable().optional(),
    messageClass: z.string().nullable().optional(),
    decisionConfidence: z.number().nullable().optional(),
    family: z.string().optional(),
    familyRole: z.string().optional(),
    expectedUnknownMentions: z
      .array(z.object({ text: z.string() }).passthrough())
      .optional(),
    unknownMentions: z.array(unknownMention).optional(),
    sourceNamespace: optionalText,
    sourceEmojiTokens: z.array(z.string()).optional(),
    sourceEmojiSignature: optionalText,
    locationMentions: z.array(z.unknown()).optional(),
    replyContextChain: z.array(z.unknown()).optional(),
    locationPlaceholders: z
      .record(z.string(), LocationPlaceholderMetaSchema)
      .optional(),
    claimSkeleton: z.array(z.unknown()).optional(),
    locationAllowlists: z.record(z.string(), z.unknown()).optional(),
    defaultRegionId: optionalText,
  })
  .passthrough();

export type LabeledDatasetRow = z.infer<typeof LabeledDatasetRowSchema>;

/** A row that carries an embedding vector. */
export type EmbeddedDatasetRow = LabeledDatasetRow & { embedding: number[] };

export class LabeledDatasetFormatError extends Error {
  override readonly name = 'LabeledDatasetFormatError';
}

export async function readLabeledDatasetManifest(
  datasetDir: string,
): Promise<LabeledDatasetManifest> {
  const path = join(datasetDir, LABELED_DATASET_MANIFEST);
  const json: unknown = JSON.parse(await readFile(path, 'utf8'));
  const parsed = LabeledDatasetManifestSchema.safeParse(json);
  if (!parsed.success) {
    throw new LabeledDatasetFormatError(`${path}: ${issueText(parsed.error)}`);
  }
  return parsed.data;
}

export async function writeLabeledDatasetManifest(
  datasetDir: string,
  manifest: LabeledDatasetManifest,
): Promise<void> {
  await writeFile(
    join(datasetDir, LABELED_DATASET_MANIFEST),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );
}

/** Every row of the dataset, in file order; an invalid row refuses the read. */
export async function* labeledDatasetRows(
  datasetDir: string,
): AsyncGenerator<LabeledDatasetRow> {
  const path = join(datasetDir, LABELED_DATASET_ROWS);
  let line = 0;
  for await (const json of readJsonl(path)) {
    line += 1;
    const parsed = LabeledDatasetRowSchema.safeParse(json);
    if (!parsed.success) {
      throw new LabeledDatasetFormatError(
        `${path} row ${line}: ${issueText(parsed.error)}`,
      );
    }
    yield parsed.data;
  }
}

/** Rows that carry an embedding vector; only these take part in retrieval. */
export async function* embeddedDatasetRows(
  datasetDir: string,
): AsyncGenerator<EmbeddedDatasetRow> {
  for await (const row of labeledDatasetRows(datasetDir)) {
    if (row.embedding) {
      yield { ...row, embedding: row.embedding };
    }
  }
}

function issueText(error: z.ZodError): string {
  const issue = error.issues[0];
  return `${issue?.path.join('.') || '(root)'} ${issue?.message ?? 'invalid'}`;
}
