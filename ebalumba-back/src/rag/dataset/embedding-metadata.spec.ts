import {
  RAG_CANONICALIZER_VERSION,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_EMBEDDING_VERSION,
} from '../rag.constants';
import { contextEnvelope } from '../context-envelope';
import {
  assertEmbeddingMetadata,
  assertManifestEmbeddingMetadata,
  currentEmbeddingMetadata,
  RagEmbeddingCompatibilityError,
} from './embedding-metadata';

const EMPTY_CONTEXT = contextEnvelope({ current: '' }).representation;

const expected = currentEmbeddingMetadata({
  embeddingProvider: 'local-transformers',
  embeddingModel: 'Xenova/multilingual-e5-small',
  embeddingDimensions: 384,
});

function currentRow(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: 'row-1',
    contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
    canonicalizerVersion: RAG_CANONICALIZER_VERSION,
    embeddingRevision: RAG_EMBEDDING_VERSION,
    embeddingModel: expected.embeddingModel,
    embeddingDimensions: expected.embeddingDimensions,
    embedding: new Array<number>(expected.embeddingDimensions).fill(0),
    contextRepresentation: EMPTY_CONTEXT,
    sourceNamespace: null,
    sourceEmojiTokens: [],
    sourceEmojiSignature: 'CURRENT',
    ...overrides,
  };
}

describe('embedding metadata compatibility', () => {
  it('rejects a row without contextRepresentationVersion', () => {
    const row = currentRow();
    delete row.contextRepresentationVersion;
    expect(() => assertEmbeddingMetadata(row, expected)).toThrow(
      RagEmbeddingCompatibilityError,
    );
  });

  it('rejects a row without canonicalizerVersion', () => {
    const row = currentRow();
    delete row.canonicalizerVersion;
    expect(() => assertEmbeddingMetadata(row, expected)).toThrow(
      /canonicalizerVersion/,
    );
  });

  it('rejects representation version 1 when current is 2', () => {
    expect(() =>
      assertEmbeddingMetadata(
        currentRow({ contextRepresentationVersion: '1' }),
        expected,
      ),
    ).toThrow(/contextRepresentationVersion/);
  });

  it('accepts a row embedded with the current versions', () => {
    expect(() => assertEmbeddingMetadata(currentRow(), expected)).not.toThrow();
    expect(() =>
      assertManifestEmbeddingMetadata(
        {
          contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
          canonicalizerVersion: RAG_CANONICALIZER_VERSION,
          embeddingRevision: RAG_EMBEDDING_VERSION,
          embeddingModel: expected.embeddingModel,
          embeddingDimensions: expected.embeddingDimensions,
        },
        expected,
      ),
    ).not.toThrow();
  });

  it('rejects a manifest or row embedded by another provider', () => {
    const manifest = {
      embeddingProvider: 'openai',
      contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
      canonicalizerVersion: RAG_CANONICALIZER_VERSION,
      embeddingRevision: RAG_EMBEDDING_VERSION,
      embeddingModel: expected.embeddingModel,
      embeddingDimensions: expected.embeddingDimensions,
    };
    expect(() => assertManifestEmbeddingMetadata(manifest, expected)).toThrow(
      /manifest embeddingProvider openai does not match local-transformers/,
    );
    expect(() =>
      assertEmbeddingMetadata(
        currentRow({ embeddingProvider: 'openai' }),
        expected,
      ),
    ).toThrow(/embeddingProvider/);
    expect(() =>
      assertManifestEmbeddingMetadata(
        { ...manifest, embeddingProvider: 'local-transformers' },
        expected,
      ),
    ).not.toThrow();
  });

  it('rejects a row whose emoji signature does not match the embedded context', () => {
    const token = '[SRC_EMOJI_' + 'a'.repeat(64) + ']';
    expect(() =>
      assertEmbeddingMetadata(
        currentRow({
          contextRepresentation: contextEnvelope({ current: token })
            .representation,
          sourceNamespace: 'tg:channel:1',
          sourceEmojiTokens: [token],
          sourceEmojiSignature: 'CURRENT',
        }),
        expected,
      ),
    ).toThrow(/sourceEmojiSignature/);
  });

  it('rejects stored emoji tokens that differ from the envelope', () => {
    const token = '[SRC_EMOJI_' + 'c'.repeat(64) + ']';
    const envelope = contextEnvelope({ current: token });
    expect(() =>
      assertEmbeddingMetadata(
        currentRow({
          contextRepresentation: envelope.representation,
          sourceNamespace: 'tg:channel:1',
          sourceEmojiTokens: [],
          sourceEmojiSignature: 'CURRENT|' + token,
        }),
        expected,
      ),
    ).toThrow(/sourceEmojiTokens/);
  });

  it('rejects SRC_EMOJI tokens when sourceNamespace is null', () => {
    const token = '[SRC_EMOJI_' + 'b'.repeat(64) + ']';
    expect(() =>
      assertEmbeddingMetadata(
        currentRow({
          contextRepresentation: contextEnvelope({ current: token })
            .representation,
          sourceNamespace: null,
          sourceEmojiTokens: [token],
          sourceEmojiSignature: `CURRENT|${token}`,
        }),
        expected,
      ),
    ).toThrow(/sourceNamespace/);
  });

  it('rejects raw emoji left in the canonical envelope', () => {
    expect(() =>
      assertEmbeddingMetadata(
        currentRow({
          contextRepresentation: contextEnvelope({
            current: '🌊 toward Port Aldin',
          }).representation,
        }),
        expected,
      ),
    ).toThrow(/raw emoji/);
  });

  it('rejects a namespace that is not tg:channel or a normalized tg:external id', () => {
    expect(() =>
      assertEmbeddingMetadata(
        currentRow({ sourceNamespace: 'tg:external:ArcadiaWire' }),
        expected,
      ),
    ).toThrow(/sourceNamespace/);
    expect(() =>
      assertEmbeddingMetadata(
        currentRow({
          sourceNamespace: 'tg:external:11111111-1111-4111-8111-111111111111',
        }),
        expected,
      ),
    ).toThrow(/sourceNamespace/);
    expect(() =>
      assertEmbeddingMetadata(
        currentRow({ sourceNamespace: 'tg:channel:-1001000000001' }),
        expected,
      ),
    ).toThrow(/sourceNamespace/);
  });

  it('accepts a canonical channel or external namespace without emoji', () => {
    expect(() =>
      assertEmbeddingMetadata(
        currentRow({ sourceNamespace: 'tg:channel:1000000001' }),
        expected,
      ),
    ).not.toThrow();
    expect(() =>
      assertEmbeddingMetadata(
        currentRow({ sourceNamespace: 'tg:external:arcadiawire' }),
        expected,
      ),
    ).not.toThrow();
  });
});
