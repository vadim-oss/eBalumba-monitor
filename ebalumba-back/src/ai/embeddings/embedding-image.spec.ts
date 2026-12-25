import { readFileSync } from 'fs';
import { resolve } from 'path';
import { BACKEND_ROOT } from '../../common/backend-root';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
} from '../../rag/rag.constants';

/**
 * The Docker image pre-fetches the local embedding model at build time; it
 * must be the model the backend loads by default, and the runtime must look
 * for it where the build stage put it.
 */
describe('Docker image embedding model', () => {
  const dockerfile = readFileSync(resolve(BACKEND_ROOT, 'Dockerfile'), 'utf8');

  it('pre-fetches the default local embedding model', () => {
    expect(dockerfile).toContain(
      `ARG EMBEDDING_MODEL=${DEFAULT_EMBEDDING_MODEL}\n`,
    );
  });

  it('points the runtime cache at the pre-fetched model directory', () => {
    const fetchedInto = /prefetch-embedding-model\.cjs (\S+) /.exec(
      dockerfile,
    )?.[1];
    expect(fetchedInto).toBe('/app/models');
    expect(dockerfile).toContain(`ENV AI_EMBEDDING_CACHE_DIR=${fetchedInto}\n`);
    // Owned by the runtime user, which downloads any other configured model there.
    expect(dockerfile).toContain(
      `COPY --from=model --chown=node:node ${fetchedInto} ./models\n`,
    );
    expect(dockerfile).toContain('\nUSER node\n');
  });

  it('checks the pre-fetched model against the pgvector column width', () => {
    const script = readFileSync(
      resolve(BACKEND_ROOT, 'scripts', 'prefetch-embedding-model.cjs'),
      'utf8',
    );
    const expected = /const EXPECTED_DIMENSIONS = (\d+);/.exec(script)?.[1];
    expect(Number(expected)).toBe(DEFAULT_EMBEDDING_DIMENSIONS);
  });
});
