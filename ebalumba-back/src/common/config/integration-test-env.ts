import { AI_PROVIDER_PROFILES } from '../../ai/providers/provider-spec';
import { parseEnvSubset } from './env.schema';

/**
 * Switches and connection settings of the opt-in test suites. The flags are
 * set by the `scripts/run-*.cjs` runners (or the shell), never by `.env`, so a
 * plain `npm test` stays offline; they are therefore not part of the
 * application schema.
 */
type Source = Readonly<Record<string, string | undefined>>;

const isOn = (value: string | undefined): boolean =>
  (value ?? '').trim().toLowerCase() === 'true';

export interface PostgresIntegrationEnv {
  /** POSTGRES_INTEGRATION_TEST=true (set by `npm run test:pg-integration`). */
  enabled: boolean;
  host: string;
  port: number;
  user: string | undefined;
  password: string | undefined;
  database: string | undefined;
}

export function postgresIntegrationEnv(
  source: Source = process.env,
): PostgresIntegrationEnv {
  const { POSTGRES_HOST, POSTGRES_PORT } = parseEnvSubset(
    ['POSTGRES_HOST', 'POSTGRES_PORT'],
    source,
  );
  return {
    enabled: isOn(source.POSTGRES_INTEGRATION_TEST),
    host: POSTGRES_HOST,
    port: POSTGRES_PORT,
    user: source.POSTGRES_USER,
    password: source.POSTGRES_PASSWORD,
    database: source.POSTGRES_DB,
  };
}

export interface GeminiTestEnv {
  /** The suite flag is on and a Gemini key is present. */
  enabled: boolean;
  apiKey: string;
  model: string;
}

/**
 * `AI_GEMINI_INTEGRATION_TEST` gates `npm run test:integration`,
 * `AI_LIVE_EVAL_ENABLED` gates `npm run test:live-eval`.
 */
export function geminiTestEnv(
  flag: 'AI_GEMINI_INTEGRATION_TEST' | 'AI_LIVE_EVAL_ENABLED',
  source: Source = process.env,
): GeminiTestEnv {
  const { AI_GEMINI_API_KEY, AI_MODEL } = parseEnvSubset(
    ['AI_GEMINI_API_KEY', 'AI_MODEL'],
    source,
  );
  return {
    enabled: isOn(source[flag]) && AI_GEMINI_API_KEY.length > 0,
    apiKey: AI_GEMINI_API_KEY,
    model: AI_MODEL || AI_PROVIDER_PROFILES.gemini.defaultModel,
  };
}

/** E2E_DB=true runs the e2e specs that need PostgreSQL and Redis. */
export function e2eDatabaseEnabled(source: Source = process.env): boolean {
  return isOn(source.E2E_DB);
}

/** Skip reasons of the gated suites (see `describeWhen`): the variables that open each gate. */
export const SKIP_REASONS = {
  postgres:
    'needs PostgreSQL: set POSTGRES_INTEGRATION_TEST=true and POSTGRES_HOST, POSTGRES_PORT, POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB (npm run test:pg-integration)',
  geminiIntegration:
    'needs a Gemini key: set AI_GEMINI_API_KEY and AI_GEMINI_INTEGRATION_TEST=true (npm run test:integration)',
  geminiLiveEval:
    'needs a Gemini key: set AI_GEMINI_API_KEY and AI_LIVE_EVAL_ENABLED=true (npm run test:live-eval)',

  e2eDatabase:
    'needs PostgreSQL and Redis: set E2E_DB=true and the POSTGRES_* / REDIS_* connection variables',
} as const;

/**
 * Sets variables in `process.env` for an in-process end-to-end application
 * (its own database, a webhook secret) and returns a function that restores
 * the previous values. Only test suites call it.
 */
export function applyEnvOverrides(
  overrides: Readonly<Record<string, string>>,
): () => void {
  const previous = Object.keys(overrides).map(
    (key) => [key, process.env[key]] as const,
  );
  Object.assign(process.env, overrides);
  return () => {
    for (const [key, value] of previous) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  };
}
