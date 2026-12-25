import {
  applyE5DocumentPrefix,
  applyE5QueryPrefix,
  isE5Model,
} from './e5-prefix';

describe('E5 prefixes', () => {
  it('prefixes stored documents as passage and retrieval as query', () => {
    expect(
      applyE5DocumentPrefix(
        'Xenova/multilingual-e5-small',
        'storm cell heading toward LOC_1',
      ),
    ).toBe('passage: storm cell heading toward LOC_1');
    expect(
      applyE5QueryPrefix(
        'Xenova/multilingual-e5-small',
        'storm cell heading toward LOC_1',
      ),
    ).toBe('query: storm cell heading toward LOC_1');
  });

  it('does not prefix non-E5 models', () => {
    expect(applyE5DocumentPrefix('other-model', 'text')).toBe('text');
    expect(applyE5QueryPrefix('other-model', 'text')).toBe('text');
  });

  it.each([
    ['Xenova/multilingual-e5-small', true],
    ['intfloat/e5-base-v2', true],
    ['e5-large', true],
    ['text-embedding-3-small', false],
    ['Xenova/all-MiniLM-L6-v2', false],
    ['acme/bge5-small', false],
    ['acme/sentence-e50', false],
  ])('treats %s as E5: %s', (model, expected) => {
    expect(isE5Model(model)).toBe(expected);
  });
});
