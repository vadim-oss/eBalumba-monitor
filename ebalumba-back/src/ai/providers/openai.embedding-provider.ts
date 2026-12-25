import { OpenAIEmbeddings } from '@langchain/openai';
import type { AppConfig } from '../../common/config/app-config.service';
import { EMBEDDING_PROVIDER_NAMES } from '../../rag/rag.constants';
import type { EmbeddingProvider } from '../interfaces/embedding.provider';
import {
  assertEmbeddingDimension,
  EmbeddingUnavailableError,
  l2Normalize,
} from '../embeddings/embedding-vector';

/** The two calls of LangChain's `Embeddings` this provider uses. */
export type OpenAiEmbeddingsClient = Pick<
  OpenAIEmbeddings,
  'embedDocuments' | 'embedQuery'
>;

/**
 * Embeddings from the OpenAI API through `@langchain/openai`. The model is
 * asked for exactly the corpus dimensions (`dimensions`, supported by the
 * `text-embedding-3` family), so its vectors fit the 384-dim pgvector column.
 * No E5 `query:`/`passage:` prefixes: those belong to the E5 models only.
 * Request failures surface as `EmbeddingUnavailableError`, the same signal
 * the local model gives when it cannot load, so capture defers and local
 * resolution reports the embedding as unavailable.
 */
export class OpenAiEmbeddingProvider implements EmbeddingProvider {
  readonly name = EMBEDDING_PROVIDER_NAMES.openai;

  constructor(
    private readonly client: OpenAiEmbeddingsClient,
    private readonly dimensions: number,
  ) {}

  static fromConfig(appConfig: AppConfig): OpenAiEmbeddingProvider {
    const ai = appConfig.ai;
    const client = new OpenAIEmbeddings({
      apiKey: ai.openaiApiKey(),
      model: ai.embeddingModel(),
      dimensions: ai.embeddingDimensions(),
      timeout: ai.timeoutMs(),
      maxRetries: 0,
      ...(ai.openaiBaseUrl()
        ? { configuration: { baseURL: ai.openaiBaseUrl() } }
        : {}),
    });
    return new OpenAiEmbeddingProvider(client, ai.embeddingDimensions());
  }

  async embedDocument(text: string): Promise<number[]> {
    const [vector] = await this.embedDocumentBatch([text]);
    return vector;
  }

  async embedDocumentBatch(texts: string[]): Promise<number[][]> {
    const vectors = await this.request(() => this.client.embedDocuments(texts));
    return vectors.map((vector) => this.checked(vector));
  }

  async embedQuery(text: string): Promise<number[]> {
    return this.checked(await this.request(() => this.client.embedQuery(text)));
  }

  private async request<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      throw new EmbeddingUnavailableError(
        `OpenAI embeddings request failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
        { cause: error },
      );
    }
  }

  private checked(vector: number[]): number[] {
    const normalized = l2Normalize(vector);
    assertEmbeddingDimension(normalized, this.dimensions);
    return normalized;
  }
}
