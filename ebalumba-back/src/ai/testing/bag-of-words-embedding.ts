import { l2Normalize } from '../embeddings/embedding-vector';
import type { EmbeddingProvider } from '../interfaces/embedding.provider';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  EMBEDDING_PROVIDER_NAMES,
} from '../../rag/rag.constants';

/**
 * Deterministic bag-of-words vectors for specs that need pgvector retrieval
 * without the local embedding model: equal texts embed equally, texts that
 * share words are close. Stored under the local provider's name so the
 * retrieval filters treat the rows as one corpus.
 */
function bagOfWordsEmbedding(text: string): number[] {
  const vector = new Array<number>(DEFAULT_EMBEDDING_DIMENSIONS).fill(0);
  for (const token of text.toLowerCase().split(/[^a-z0-9_]+/)) {
    if (!token) {
      continue;
    }
    let hash = 7;
    for (const char of token) {
      hash = (hash * 31 + char.charCodeAt(0)) % DEFAULT_EMBEDDING_DIMENSIONS;
    }
    vector[hash] += 1;
  }
  return l2Normalize(vector);
}

export const bagOfWordsEmbeddingProvider: EmbeddingProvider = {
  name: EMBEDDING_PROVIDER_NAMES.local,
  embedDocument: (text) => Promise.resolve(bagOfWordsEmbedding(text)),
  embedQuery: (text) => Promise.resolve(bagOfWordsEmbedding(text)),
  embedDocumentBatch: (texts) =>
    Promise.resolve(texts.map(bagOfWordsEmbedding)),
};
