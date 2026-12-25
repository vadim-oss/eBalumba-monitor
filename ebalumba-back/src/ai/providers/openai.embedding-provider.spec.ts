import { DEFAULT_EMBEDDING_DIMENSIONS } from '../../rag/rag.constants';
import { EmbeddingUnavailableError } from '../embeddings/embedding-vector';
import {
  OpenAiEmbeddingProvider,
  type OpenAiEmbeddingsClient,
} from './openai.embedding-provider';

function vectorOf(length: number, scale = 2): number[] {
  return Array.from({ length }, (_, index) => (index === 0 ? scale : 0));
}

function clientReturning(vector: number[]) {
  const client = {
    embedDocuments: jest.fn((texts: string[]) =>
      Promise.resolve(texts.map(() => vector)),
    ),
    embedQuery: jest.fn((_text: string) => Promise.resolve(vector)),
  };
  return client;
}

describe('OpenAiEmbeddingProvider', () => {
  it('sends texts without E5 prefixes and returns unit vectors of the corpus size', async () => {
    const client = clientReturning(vectorOf(DEFAULT_EMBEDDING_DIMENSIONS));
    const provider = new OpenAiEmbeddingProvider(
      client,
      DEFAULT_EMBEDDING_DIMENSIONS,
    );

    const document = await provider.embedDocument('tornado near Riverton');
    const query = await provider.embedQuery('tornado near Riverton');
    const batch = await provider.embedDocumentBatch(['a', 'b']);

    expect(provider.name).toBe('openai');
    expect(client.embedDocuments).toHaveBeenNthCalledWith(1, [
      'tornado near Riverton',
    ]);
    expect(client.embedQuery).toHaveBeenCalledWith('tornado near Riverton');
    expect(client.embedDocuments).toHaveBeenNthCalledWith(2, ['a', 'b']);
    for (const vector of [document, query, ...batch]) {
      expect(vector).toHaveLength(DEFAULT_EMBEDDING_DIMENSIONS);
      expect(vector[0]).toBeCloseTo(1);
    }
  });

  it('rejects vectors of another size', async () => {
    const provider = new OpenAiEmbeddingProvider(
      clientReturning(vectorOf(1536)),
      DEFAULT_EMBEDDING_DIMENSIONS,
    );
    await expect(provider.embedQuery('text')).rejects.toThrow(
      /expected 384, got 1536/,
    );
  });

  it('reports request failures as an unavailable embedding', async () => {
    const client: OpenAiEmbeddingsClient = {
      embedDocuments: () => Promise.reject(new Error('429 rate limited')),
      embedQuery: () => Promise.reject(new Error('timeout')),
    };
    const provider = new OpenAiEmbeddingProvider(
      client,
      DEFAULT_EMBEDDING_DIMENSIONS,
    );
    await expect(provider.embedDocument('text')).rejects.toBeInstanceOf(
      EmbeddingUnavailableError,
    );
    await expect(provider.embedQuery('text')).rejects.toThrow(
      'OpenAI embeddings request failed: timeout',
    );
  });
});
