import { graphemeSpans } from '../../processing/semantic/grapheme';
import { isEmojiGrapheme } from '../../processing/semantic/source-emoji';
import { isCanonicalSourceNamespace } from '../../processing/semantic/source-namespace';
import {
  parseCanonicalContextEnvelope,
  sourceEmojiSignatureFromSegments,
  sourceEmojiTokensFromSegments,
} from '../context-envelope';
import {
  RAG_CANONICALIZER_VERSION,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_EMBEDDING_VERSION,
} from '../rag.constants';

export class RagEmbeddingCompatibilityError extends Error {
  override readonly name = 'RagEmbeddingCompatibilityError';
}

export interface EmbeddingMetadataExpectation {
  /** Name of the provider whose vectors the reader compares against. */
  embeddingProvider: string;
  embeddingModel: string;
  embeddingDimensions: number;
  embeddingRevision: string;
  canonicalizerVersion: string;
  contextRepresentationVersion: string;
}

export function currentEmbeddingMetadata(input: {
  embeddingProvider: string;
  embeddingModel: string;
  embeddingDimensions: number;
}): EmbeddingMetadataExpectation {
  return {
    embeddingProvider: input.embeddingProvider,
    embeddingModel: input.embeddingModel,
    embeddingDimensions: input.embeddingDimensions,
    embeddingRevision: RAG_EMBEDDING_VERSION,
    canonicalizerVersion: RAG_CANONICALIZER_VERSION,
    contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
  };
}

const ROW_FIELDS = [
  'contextRepresentationVersion',
  'canonicalizerVersion',
  'embeddingRevision',
  'embeddingModel',
  'embeddingDimensions',
] as const;

/**
 * `embeddingProvider` is optional in the dataset format; when a manifest or
 * row names one, it must be the expected provider (vectors of different
 * providers never share a neighbourhood).
 */
export function assertEmbeddingMetadata(
  row: Record<string, unknown>,
  expected: EmbeddingMetadataExpectation,
  label = 'row',
): void {
  const missing = ROW_FIELDS.filter((field) => {
    const value = row[field];
    return value == null || value === '';
  });
  if (missing.length > 0) {
    throw new RagEmbeddingCompatibilityError(
      `${label} is missing embedding metadata: ${missing.join(', ')}`,
    );
  }
  if (
    String(row.contextRepresentationVersion) !==
    expected.contextRepresentationVersion
  ) {
    throw new RagEmbeddingCompatibilityError(
      `${label} contextRepresentationVersion ${String(row.contextRepresentationVersion)} does not match ${expected.contextRepresentationVersion}`,
    );
  }
  if (String(row.canonicalizerVersion) !== expected.canonicalizerVersion) {
    throw new RagEmbeddingCompatibilityError(
      `${label} canonicalizerVersion ${String(row.canonicalizerVersion)} does not match ${expected.canonicalizerVersion}`,
    );
  }
  if (String(row.embeddingRevision) !== expected.embeddingRevision) {
    throw new RagEmbeddingCompatibilityError(
      `${label} embeddingRevision ${String(row.embeddingRevision)} does not match ${expected.embeddingRevision}`,
    );
  }
  const provider = row.embeddingProvider;
  if (provider != null && provider !== expected.embeddingProvider) {
    throw new RagEmbeddingCompatibilityError(
      `${label} embeddingProvider ${typeof provider === 'string' ? provider : JSON.stringify(provider)} does not match ${expected.embeddingProvider}`,
    );
  }
  if (String(row.embeddingModel) !== expected.embeddingModel) {
    throw new RagEmbeddingCompatibilityError(
      `${label} embeddingModel ${String(row.embeddingModel)} does not match ${expected.embeddingModel}`,
    );
  }
  if (Number(row.embeddingDimensions) !== expected.embeddingDimensions) {
    throw new RagEmbeddingCompatibilityError(
      `${label} embeddingDimensions ${String(row.embeddingDimensions)} does not match ${expected.embeddingDimensions}`,
    );
  }
  if (
    Array.isArray(row.embedding) &&
    row.embedding.length !== expected.embeddingDimensions
  ) {
    throw new RagEmbeddingCompatibilityError(
      `${label} embedding length ${row.embedding.length} does not match ${expected.embeddingDimensions}`,
    );
  }
  if (label !== 'manifest') {
    assertEmojiEmbeddingMetadata(row, label);
  }
}

export function assertEmojiEmbeddingMetadata(
  row: Record<string, unknown>,
  label = 'row',
): void {
  assertEmojiFieldsPresent(row, label);
  if (!Array.isArray(row.sourceEmojiTokens)) {
    throw new RagEmbeddingCompatibilityError(
      `${label} sourceEmojiTokens must be an array`,
    );
  }
  if (typeof row.sourceEmojiSignature !== 'string') {
    throw new RagEmbeddingCompatibilityError(
      `${label} sourceEmojiSignature must be a string`,
    );
  }
  if (!isCanonicalSourceNamespace(row.sourceNamespace)) {
    throw new RagEmbeddingCompatibilityError(
      `${label} sourceNamespace is not canonical`,
    );
  }
  if (typeof row.contextRepresentation !== 'string') {
    throw new RagEmbeddingCompatibilityError(
      `${label} is missing contextRepresentation`,
    );
  }
  const envelope = parseEnvelopeOrThrow(row.contextRepresentation, label);
  if (envelope.segments.some((segment) => textHasEmoji(segment.text))) {
    throw new RagEmbeddingCompatibilityError(
      `${label} canonical contextRepresentation contains raw emoji`,
    );
  }
  const tokens = sourceEmojiTokensFromSegments(envelope.segments);
  if (row.sourceNamespace == null && tokens.length > 0) {
    throw new RagEmbeddingCompatibilityError(
      `${label} sourceNamespace is required when the embedded context contains emoji`,
    );
  }
  if (!sameStrings(row.sourceEmojiTokens, tokens)) {
    throw new RagEmbeddingCompatibilityError(
      `${label} sourceEmojiTokens do not match contextRepresentation`,
    );
  }
  const signature = sourceEmojiSignatureFromSegments(envelope.segments);
  if (row.sourceEmojiSignature !== signature) {
    throw new RagEmbeddingCompatibilityError(
      `${label} sourceEmojiSignature does not match contextRepresentation`,
    );
  }
}

const EMOJI_METADATA_FIELDS = [
  'sourceNamespace',
  'sourceEmojiTokens',
  'sourceEmojiSignature',
] as const;

function assertEmojiFieldsPresent(
  row: Record<string, unknown>,
  label: string,
): void {
  for (const field of EMOJI_METADATA_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(row, field)) {
      throw new RagEmbeddingCompatibilityError(`${label} is missing ${field}`);
    }
  }
}

function parseEnvelopeOrThrow(
  contextRepresentation: string,
  label: string,
): ReturnType<typeof parseCanonicalContextEnvelope> {
  try {
    return parseCanonicalContextEnvelope(contextRepresentation);
  } catch (error) {
    const detail =
      error instanceof Error
        ? error.message
        : 'contextRepresentation is not a canonical context envelope';
    throw new RagEmbeddingCompatibilityError(`${label} ${detail}`);
  }
}

function sameStrings(left: unknown[], right: readonly string[]): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => item === right[index])
  );
}

function textHasEmoji(text: string): boolean {
  return graphemeSpans(text).some((span) => isEmojiGrapheme(span.grapheme));
}

export function assertManifestEmbeddingMetadata(
  manifest: {
    embeddingProvider?: string | null;
    contextRepresentationVersion?: string | null;
    canonicalizerVersion?: string | null;
    embeddingRevision?: string | null;
    embeddingModel?: string | null;
    embeddingDimensions?: number | null;
  },
  expected: EmbeddingMetadataExpectation,
): void {
  assertEmbeddingMetadata(
    {
      embeddingProvider: manifest.embeddingProvider,
      contextRepresentationVersion: manifest.contextRepresentationVersion,
      canonicalizerVersion: manifest.canonicalizerVersion,
      embeddingRevision: manifest.embeddingRevision,
      embeddingModel: manifest.embeddingModel,
      embeddingDimensions: manifest.embeddingDimensions,
    },
    expected,
    'manifest',
  );
}
