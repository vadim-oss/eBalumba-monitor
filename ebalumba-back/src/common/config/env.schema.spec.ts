import { readFileSync } from 'fs';
import { join } from 'path';
import { BACKEND_ROOT } from '../backend-root';
import {
  ENV_KEYS,
  InvalidEnvironmentError,
  parseEnv,
  parseEnvSubset,
} from './env.schema';
import { buildConfiguration, loadConfiguration } from './configuration';

const REQUIRED = {
  POSTGRES_USER: 'ebalumba',
  POSTGRES_PASSWORD: 'secret',
  POSTGRES_DB: 'ebalumba',
};

/** Variables whose value is a credential: the examples must leave them empty. */
const SECRET_KEY = /(_API_KEY|_API_ID|_API_HASH|_SESSION|_SECRET|_TOKEN)$/;

interface EnvExampleEntry {
  key: string;
  value: string;
  comment: string | null;
}

function readEnvExample(path: string): EnvExampleEntry[] {
  const lines = readFileSync(path, 'utf8').split(/\r?\n/);
  const entries: EnvExampleEntry[] = [];
  lines.forEach((line, index) => {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!match) {
      return;
    }
    const previous = index > 0 ? lines[index - 1] : '';
    entries.push({
      key: match[1],
      value: match[2],
      comment: previous.startsWith('# ') ? previous.slice(2).trim() : null,
    });
  });
  return entries;
}

/** Keys of the `environment:` map of one compose service. */
function composeServiceEnvKeys(compose: string, service: string): string[] {
  const lines = compose.split(/\r?\n/);
  const start = lines.findIndex((line) => line === `  ${service}:`);
  if (start < 0) {
    throw new Error(`compose service ${service} not found`);
  }
  const keys: string[] = [];
  let inEnvironment = false;
  for (const line of lines.slice(start + 1)) {
    if (/^ {2}\S/.test(line) || /^\S/.test(line)) {
      break;
    }
    if (/^ {4}\S/.test(line)) {
      inEnvironment = line.trim() === 'environment:';
      continue;
    }
    const match = /^ {6}([A-Z][A-Z0-9_]*):/.exec(line);
    if (inEnvironment && match) {
      keys.push(match[1]);
    }
  }
  return keys;
}

describe('env schema', () => {
  it('applies the defaults when only the database credentials are set', () => {
    const env = parseEnv(REQUIRED);
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4100,
      POSTGRES_PORT: 5433,
      REDIS_PORT: 6380,
      SEED_DIR: './seeds',
      LOG_LEVEL: 'log',
      LOG_FILE_PATH: '',
      AI_ENABLED: false,
      AI_TIMEOUT_MS: 30_000,
      RAG_CAPTURE_ENABLED: true,
      OFFICIAL_ALERT_PROVIDER: 'demo',
      PROCESSING_DETERMINISTIC_FINALIZE_ENABLED: true,
    });
  });

  it('treats blank values as unset', () => {
    const env = parseEnv({ ...REQUIRED, PORT: '', AI_ENABLED: ' ' });
    expect(env.PORT).toBe(4100);
    expect(env.AI_ENABLED).toBe(false);
  });

  it('coerces numbers and booleans', () => {
    const env = parseEnv({
      ...REQUIRED,
      PORT: '4200',
      RAG_AUTO_RESOLVE_ENABLED: 'FALSE',
      RAG_AUTO_RESOLVE_THRESHOLD: '0.9',
      THREAT_OFFICIAL_ALL_CLEAR_MIN_AGE_SEC: '0',
    });
    expect(env.PORT).toBe(4200);
    expect(env.RAG_AUTO_RESOLVE_ENABLED).toBe(false);
    expect(env.RAG_AUTO_RESOLVE_THRESHOLD).toBe(0.9);
    expect(env.THREAT_OFFICIAL_ALL_CLEAR_MIN_AGE_SEC).toBe(0);
  });

  it.each([
    ['POSTGRES_USER', { POSTGRES_USER: undefined }],
    ['POSTGRES_PASSWORD', { POSTGRES_PASSWORD: '' }],
    ['NODE_ENV', { NODE_ENV: 'staging' }],
    ['PORT', { PORT: 'abc' }],
    [
      'THREAT_EXPIRATION_CHECK_INTERVAL_SEC',
      { THREAT_EXPIRATION_CHECK_INTERVAL_SEC: '0' },
    ],
    ['LOG_FILE_MAX_FILES', { LOG_FILE_MAX_FILES: '-1' }],
    ['RAG_TOP_K', { RAG_TOP_K: '2.5' }],
    ['RAG_AUTO_RESOLVE_THRESHOLD', { RAG_AUTO_RESOLVE_THRESHOLD: '1.5' }],
    ['RAG_AUTO_IGNORE_THRESHOLD', { RAG_AUTO_IGNORE_THRESHOLD: '1.2' }],
    [
      'RAG_AUTO_IGNORE_MIN_VERIFIED_NEIGHBORS',
      { RAG_AUTO_IGNORE_MIN_VERIFIED_NEIGHBORS: '0' },
    ],
    [
      'RAG_AUTO_IGNORE_MIN_CLASS_AGREEMENT',
      { RAG_AUTO_IGNORE_MIN_CLASS_AGREEMENT: '2' },
    ],
    ['AI_ENABLED', { AI_ENABLED: 'yes' }],
    ['AI_PROVIDER', { AI_PROVIDER: 'mistral' }],
    ['AI_FALLBACK_PROVIDER', { AI_FALLBACK_PROVIDER: 'mistral' }],
    ['AI_OLLAMA_BASE_URL', { AI_OLLAMA_BASE_URL: 'not a url' }],
    [
      'AI_INCLUDE_THINKING_SUMMARIES',
      { AI_INCLUDE_THINKING_SUMMARIES: 'always' },
    ],
    ['OFFICIAL_ALERT_PROVIDER', { OFFICIAL_ALERT_PROVIDER: 'polling' }],
    ['CORS_ORIGINS', { CORS_ORIGINS: 'example.com' }],
    ['CORS_ORIGINS', { CORS_ORIGINS: 'https://a.example/path' }],
    ['CORS_ORIGINS', { CORS_ORIGINS: '*,https://a.example' }],
  ])('rejects an invalid %s', (key, overrides) => {
    expect(() => parseEnv({ ...REQUIRED, ...overrides })).toThrow(
      InvalidEnvironmentError,
    );
    expect(() => parseEnv({ ...REQUIRED, ...overrides })).toThrow(
      new RegExp(`- ${key}:`),
    );
  });

  it('requires the key of the selected primary LLM provider when AI is on', () => {
    expect(() =>
      parseEnv({ ...REQUIRED, AI_ENABLED: 'false', AI_PROVIDER: 'gemini' }),
    ).not.toThrow();
    expect(() =>
      parseEnv({ ...REQUIRED, AI_ENABLED: 'true', AI_PROVIDER: 'gemini' }),
    ).toThrow(/AI_GEMINI_API_KEY/);
    expect(() =>
      parseEnv({
        ...REQUIRED,
        AI_ENABLED: 'true',
        AI_PROVIDER: 'gemini',
        AI_GEMINI_API_KEY: 'test-key',
      }),
    ).not.toThrow();
    expect(() =>
      parseEnv({ ...REQUIRED, AI_ENABLED: 'true', AI_PROVIDER: 'openai' }),
    ).toThrow(/AI_OPENAI_API_KEY/);
    expect(() =>
      parseEnv({ ...REQUIRED, AI_ENABLED: 'true', AI_PROVIDER: 'anthropic' }),
    ).toThrow(/AI_ANTHROPIC_API_KEY/);
  });

  it('runs Ollama without a key, against 127.0.0.1:11435 by default', () => {
    const env = parseEnv({
      ...REQUIRED,
      AI_ENABLED: 'true',
      AI_PROVIDER: 'ollama',
    });
    expect(env.AI_PROVIDER).toBe('ollama');
    expect(env.AI_OLLAMA_BASE_URL).toBe('http://127.0.0.1:11435');
  });

  it('points the compose backend at the ollama service of the ollama profile', () => {
    const compose = readFileSync(
      join(BACKEND_ROOT, '..', 'docker-compose.yml'),
      'utf8',
    );
    expect(compose).toMatch(/^ {6}AI_OLLAMA_BASE_URL: http:\/\/ollama:11434$/m);
    expect(compose).toMatch(
      /^ {2}ollama:\n(?: {4}.*\n)*? {4}profiles: \["ollama"\]$/m,
    );
    const env = parseEnv({
      ...REQUIRED,
      AI_ENABLED: 'true',
      AI_PROVIDER: 'ollama',
      AI_OLLAMA_BASE_URL: 'http://ollama:11434',
    });
    expect(buildConfiguration(env).ai.ollamaBaseUrl).toBe(
      'http://ollama:11434',
    );
  });

  it('embeds locally by default and needs the OpenAI key for OpenAI embeddings', () => {
    const local = buildConfiguration(parseEnv(REQUIRED)).ai;
    expect(local.embeddingProvider).toBe('local');
    expect(local.embeddingModel).toBe('Xenova/multilingual-e5-small');
    expect(() =>
      parseEnv({ ...REQUIRED, AI_EMBEDDING_PROVIDER: 'openai' }),
    ).toThrow(
      /AI_OPENAI_API_KEY is required when AI_EMBEDDING_PROVIDER=openai/,
    );
    const openai = buildConfiguration(
      parseEnv({
        ...REQUIRED,
        AI_EMBEDDING_PROVIDER: 'openai',
        AI_OPENAI_API_KEY: 'sk-test',
      }),
    ).ai;
    expect(openai.embeddingProvider).toBe('openai');
    expect(openai.embeddingModel).toBe('text-embedding-3-small');
    expect(() =>
      parseEnv({ ...REQUIRED, AI_EMBEDDING_PROVIDER: 'gemini' }),
    ).toThrow(/AI_EMBEDDING_PROVIDER/);
  });

  it('accepts every provider and none as the fallback', () => {
    for (const provider of [
      'gemini',
      'openai',
      'anthropic',
      'ollama',
      'none',
    ]) {
      expect(
        parseEnv({ ...REQUIRED, AI_FALLBACK_PROVIDER: provider })
          .AI_FALLBACK_PROVIDER,
      ).toBe(provider);
    }
  });

  it('allows no CORS origin by default and parses a comma-separated list', () => {
    expect(buildConfiguration(parseEnv(REQUIRED)).corsOrigins).toEqual([]);
    expect(
      parseEnv({
        ...REQUIRED,
        CORS_ORIGINS: ' https://a.example/ , http://localhost:3000,',
      }).CORS_ORIGINS,
    ).toEqual(['https://a.example', 'http://localhost:3000']);
    expect(parseEnv({ ...REQUIRED, CORS_ORIGINS: '*' }).CORS_ORIGINS).toEqual([
      '*',
    ]);
  });

  it('retrieves by vector by default and accepts hybrid retrieval', () => {
    const vector = parseEnv(REQUIRED);
    expect(vector.RAG_RETRIEVAL_MODE).toBe('vector');
    expect(buildConfiguration(vector).rag.retrievalMode).toBe('vector');
    expect(
      parseEnv({ ...REQUIRED, RAG_RETRIEVAL_MODE: 'Hybrid' })
        .RAG_RETRIEVAL_MODE,
    ).toBe('hybrid');
    expect(() =>
      parseEnv({ ...REQUIRED, RAG_RETRIEVAL_MODE: 'keyword' }),
    ).toThrow(/RAG_RETRIEVAL_MODE/);
  });

  it('accepts every official alert provider and requires the webhook secret', () => {
    for (const provider of ['demo', 'none']) {
      expect(
        parseEnv({ ...REQUIRED, OFFICIAL_ALERT_PROVIDER: provider })
          .OFFICIAL_ALERT_PROVIDER,
      ).toBe(provider);
    }
    expect(() =>
      parseEnv({ ...REQUIRED, OFFICIAL_ALERT_PROVIDER: 'webhook' }),
    ).toThrow(/OFFICIAL_ALERT_WEBHOOK_SECRET/);
    expect(
      parseEnv({
        ...REQUIRED,
        OFFICIAL_ALERT_PROVIDER: 'webhook',
        OFFICIAL_ALERT_WEBHOOK_SECRET: 'shared-secret',
      }).OFFICIAL_ALERT_WEBHOOK_SECRET,
    ).toBe('shared-secret');
  });

  it('parses a subset without the database credentials', () => {
    expect(parseEnvSubset(['RAG_TOP_K', 'CODE_REVISION'], {})).toEqual({
      RAG_TOP_K: 5,
      CODE_REVISION: '',
    });
    expect(() => parseEnvSubset(['RAG_TOP_K'], { RAG_TOP_K: '0' })).toThrow(
      /RAG_TOP_K/,
    );
  });

  it('builds the nested configuration from the parsed environment', () => {
    const config = loadConfiguration({
      ...REQUIRED,
      AI_FALLBACK_PROVIDER: 'none',
      LOG_FILE_PATH: './logs/backend.log',
    });
    expect(config.db).toEqual({
      host: '127.0.0.1',
      port: 5433,
      user: 'ebalumba',
      password: 'secret',
      name: 'ebalumba',
    });
    expect(config.ai.fallbackProvider).toBe('none');
    expect(config.logging.filePath).toBe('./logs/backend.log');
    expect(config.seed.dir).toBe('./seeds');
  });
});

describe('ebalumba-back/.env.example', () => {
  const entries = readEnvExample(join(BACKEND_ROOT, '.env.example'));
  const exampleKeys = entries.map((entry) => entry.key);

  it('lists every schema variable exactly once and nothing else', () => {
    expect(new Set(exampleKeys).size).toBe(exampleKeys.length);
    expect([...exampleKeys].sort()).toEqual([...ENV_KEYS].sort());
  });

  it('documents every variable with a one-line comment directly above it', () => {
    const undocumented = entries
      .filter((entry) => !entry.comment)
      .map((entry) => entry.key);
    expect(undocumented).toEqual([]);
  });

  it('leaves every secret empty', () => {
    const filled = entries
      .filter((entry) => SECRET_KEY.test(entry.key) && entry.value !== '')
      .map((entry) => entry.key);
    expect(filled).toEqual([]);
  });

  it('shows the code defaults (database credentials aside)', () => {
    const example = Object.fromEntries(
      entries.map((entry) => [entry.key, entry.value]),
    );
    const credentialsOnly = {
      POSTGRES_USER: example.POSTGRES_USER,
      POSTGRES_PASSWORD: example.POSTGRES_PASSWORD,
      POSTGRES_DB: example.POSTGRES_DB,
    };
    expect(buildConfiguration(parseEnv(example))).toEqual(
      buildConfiguration(parseEnv(credentialsOnly)),
    );
  });
});

describe('repository-level env files', () => {
  const repoRoot = join(BACKEND_ROOT, '..');
  const schemaKeys = new Set<string>(ENV_KEYS);

  it('root .env.example only sets backend variables, with secrets empty', () => {
    const entries = readEnvExample(join(repoRoot, '.env.example'));
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.filter((entry) => !schemaKeys.has(entry.key))).toEqual([]);
    expect(
      entries.filter(
        (entry) => SECRET_KEY.test(entry.key) && entry.value !== '',
      ),
    ).toEqual([]);
  });

  it('documents every docker-compose ${VAR} placeholder in the root .env.example', () => {
    const compose = readFileSync(join(repoRoot, 'docker-compose.yml'), 'utf8');
    const placeholders = [
      ...new Set(
        [...compose.matchAll(/\$\{([A-Z0-9_]+)[^}]*\}/g)].map(
          (match) => match[1],
        ),
      ),
    ];
    const documented = new Set(
      readEnvExample(join(repoRoot, '.env.example')).map((entry) => entry.key),
    );
    expect(placeholders.length).toBeGreaterThan(0);
    expect(placeholders.filter((key) => !documented.has(key))).toEqual([]);
  });

  it('docker-compose backend environment only sets backend variables', () => {
    const compose = readFileSync(join(repoRoot, 'docker-compose.yml'), 'utf8');
    const keys = composeServiceEnvKeys(compose, 'backend');
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.filter((key) => !schemaKeys.has(key))).toEqual([]);
  });
});
