export class EmbeddingUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'EmbeddingUnavailableError';
  }
}

export function l2Normalize(vector: number[]): number[] {
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  if (!Number.isFinite(norm) || norm === 0) {
    throw new Error('Cannot L2-normalize an empty or non-finite vector');
  }
  return vector.map((value) => value / norm);
}

export function assertEmbeddingDimension(
  vector: number[],
  expected: number,
): void {
  if (vector.length !== expected) {
    throw new Error(
      `Embedding dimension mismatch: expected ${expected}, got ${vector.length}`,
    );
  }
}

export function cosineSimilarity(left: number[], right: number[]): number {
  if (left.length !== right.length) {
    throw new Error(
      `cosineSimilarity length mismatch: ${left.length} vs ${right.length}`,
    );
  }
  let dot = 0;
  for (let i = 0; i < left.length; i += 1) {
    dot += left[i] * right[i];
  }
  return dot;
}

export function toPgVectorLiteral(vector: number[]): string {
  if (vector.length === 0 || vector.some((value) => !Number.isFinite(value))) {
    throw new Error('pgvector literal requires a finite non-empty vector');
  }
  return `[${vector.join(',')}]`;
}
