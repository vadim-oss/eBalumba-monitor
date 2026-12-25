import { cosineSimilarity } from '../embeddings/embedding-vector';
import { LocalTransformersEmbeddingProvider } from '../providers/local-transformers.embedding-provider';
import type { AppConfig } from '../../common/config/app-config.service';
import { parseEnvSubset } from '../../common/config/env.schema';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
} from '../../rag/rag.constants';

export async function runEmbeddingIntegrationSmoke(): Promise<void> {
  const { AI_EMBEDDING_CACHE_DIR } = parseEnvSubset(['AI_EMBEDDING_CACHE_DIR']);
  const provider = new LocalTransformersEmbeddingProvider({
    ai: {
      embeddingModel: () => DEFAULT_EMBEDDING_MODEL,
      embeddingDimensions: () => DEFAULT_EMBEDDING_DIMENSIONS,
      embeddingCacheDir: () => AI_EMBEDDING_CACHE_DIR,
    },
  } as AppConfig);
  const tornado = 'tornado heading toward port aldin';
  const paraphrase = 'funnel cloud moving in the direction of port aldin';
  const casino = 'casino advertisement and prize draw';
  const [docTornado, docParaphrase, docCasino] =
    await provider.embedDocumentBatch([tornado, paraphrase, casino]);
  if (docTornado.length !== DEFAULT_EMBEDDING_DIMENSIONS) {
    throw new Error(`expected ${DEFAULT_EMBEDDING_DIMENSIONS} dims`);
  }
  assertUnit(docTornado);
  assertUnit(docParaphrase);
  assertUnit(docCasino);
  const queryParaphrase = await provider.embedQuery(paraphrase);
  assertUnit(queryParaphrase);
  const sameTextQuery = await provider.embedQuery(tornado);
  if (sameTextQuery.every((value, index) => value === docTornado[index])) {
    throw new Error(
      'query and document embeddings must use different E5 prefixes',
    );
  }
  if (
    cosineSimilarity(docTornado, docParaphrase) <=
    cosineSimilarity(docTornado, docCasino)
  ) {
    throw new Error('Paraphrase should be closer than casino ad (document)');
  }
  if (
    cosineSimilarity(queryParaphrase, docTornado) <=
    cosineSimilarity(queryParaphrase, docCasino)
  ) {
    throw new Error('Paraphrase should be closer than casino ad (query)');
  }
}

function assertUnit(vector: number[]): void {
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (Math.abs(norm - 1) > 1e-4) {
    throw new Error(`vector is not L2-normalized: ${norm}`);
  }
}
