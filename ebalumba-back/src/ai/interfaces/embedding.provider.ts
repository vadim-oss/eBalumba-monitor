export interface EmbeddingProvider {
  readonly name: string;
  embedDocument(text: string): Promise<number[]>;
  embedDocumentBatch(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}
