import { readFileSync } from 'fs';
import { join } from 'path';
import { BACKEND_ROOT } from '../backend-root';
import { ENV_KEYS, type EnvKey, parseEnvSubset } from './env.schema';

/**
 * Compose placeholders whose fallback deliberately differs from the schema
 * default: the stack starts its Redis service, so the LLM answer cache is on
 * (it is used only once AI_ENABLED=true).
 */
const COMPOSE_OVERRIDES: ReadonlySet<string> = new Set(['AI_CACHING_ENABLED']);

/**
 * Variables the schema requires (no default), such as the PostgreSQL
 * credentials: compose supplies its local value, there is no default to match.
 */
function hasSchemaDefault(key: EnvKey): boolean {
  try {
    parseEnvSubset([key], {});
    return true;
  } catch {
    return false;
  }
}

describe('compose backend settings', () => {
  const compose = readFileSync(
    join(BACKEND_ROOT, '..', 'docker-compose.yml'),
    'utf8',
  );

  it('leaves capture, auto-resolve and the gate thresholds at the schema defaults', () => {
    for (const key of [
      'RAG_CAPTURE_ENABLED',
      'RAG_AUTO_RESOLVE_ENABLED',
      'RAG_AUTO_RESOLVE_THRESHOLD',
      'RAG_AUTO_IGNORE_THRESHOLD',
      'RAG_AUTO_IGNORE_MIN_VERIFIED_NEIGHBORS',
      'RAG_AUTO_IGNORE_MIN_CLASS_AGREEMENT',
    ]) {
      expect(compose).not.toContain(`${key}:`);
    }
  });

  it('falls back to the schema default in every ${VAR:-default} placeholder, except the documented overrides', () => {
    expect(
      ['POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DB'].map((key) =>
        compose.includes(`\${${key}:-ebalumba}`),
      ),
    ).toEqual([true, true, true]);
    const placeholders = [
      ...compose.matchAll(/\$\{([A-Z0-9_]+):-([^}]*)\}/g),
    ].map(([, key, fallback]) => ({ key, fallback }));
    expect(placeholders.length).toBeGreaterThan(0);

    const keys = new Set<string>(ENV_KEYS);
    const differing = placeholders
      .filter(({ key }) => keys.has(key) && hasSchemaDefault(key as EnvKey))
      .filter(({ key, fallback }) => {
        const envKey = key as EnvKey;
        return (
          JSON.stringify(parseEnvSubset([envKey], { [key]: fallback })) !==
          JSON.stringify(parseEnvSubset([envKey], {}))
        );
      })
      .map(({ key }) => key);

    expect(differing.sort()).toEqual([...COMPOSE_OVERRIDES].sort());
  });

  it('keeps the embedding model the image pre-fetched (no cache override or volume)', () => {
    expect(compose).not.toContain('AI_EMBEDDING_CACHE_DIR');
    expect(compose).not.toMatch(/embedding_cache/);
  });
});
