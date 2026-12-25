import {
  assertEmbeddingDimension,
  cosineSimilarity,
  l2Normalize,
  toPgVectorLiteral,
} from './embedding-vector';

describe('embedding-vector', () => {
  it('L2-normalizes vectors for cosine distance', () => {
    const normalized = l2Normalize([3, 4]);
    expect(normalized[0]).toBeCloseTo(0.6);
    expect(normalized[1]).toBeCloseTo(0.8);
    expect(cosineSimilarity(normalized, normalized)).toBeCloseTo(1);
  });

  it('rejects the wrong embedding dimension', () => {
    expect(() => assertEmbeddingDimension([1, 2], 384)).toThrow(
      /dimension mismatch/,
    );
  });

  it('formats a parameterized pgvector literal', () => {
    expect(toPgVectorLiteral([0.1, 0.2])).toBe('[0.1,0.2]');
  });
});
