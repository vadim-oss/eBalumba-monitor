import { isAbsolute, join, resolve } from 'node:path';
import { BACKEND_ROOT, resolveBackendPath } from './backend-root';

describe('resolveBackendPath', () => {
  it('resolves a relative path against the backend root, not the working directory', () => {
    expect(resolveBackendPath('.cache/embeddings')).toBe(
      join(BACKEND_ROOT, '.cache', 'embeddings'),
    );
  });

  it('keeps an absolute path', () => {
    const absolute = resolve('/srv/models');
    expect(isAbsolute(absolute)).toBe(true);
    expect(resolveBackendPath(absolute)).toBe(absolute);
  });
});
