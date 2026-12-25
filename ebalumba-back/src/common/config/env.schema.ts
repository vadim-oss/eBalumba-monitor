import { z } from 'zod';
import {
  DEFAULT_EMBEDDING_CACHE_DIR,
  DEFAULT_RAG_AUTO_IGNORE_MIN_CLASS_AGREEMENT,
  DEFAULT_RAG_AUTO_IGNORE_MIN_VERIFIED_NEIGHBORS,
  DEFAULT_RAG_MIN_SKELETON_AGREEMENT,
  DEFAULT_RAG_MIN_VERIFIED_NEIGHBORS,
  DEFAULT_RAG_RETRIEVAL_MODE,
  DEFAULT_RAG_TOP_K,
  DEFAULT_RAG_WORKER_BATCH_SIZE,
  DEFAULT_RAG_WORKER_CONCURRENCY,
  DEFAULT_RAG_WORKER_INTERVAL_SEC,
  DEFAULT_VECTOR_AUTO_IGNORE_THRESHOLD,
  DEFAULT_VECTOR_AUTO_RESOLVE_THRESHOLD,
  RAG_RETRIEVAL_MODES,
} from '../../rag/rag.constants';
import {
  DEFAULT_OFFICIAL_ALERT_PROVIDER,
  OFFICIAL_ALERT_PROVIDER_KINDS,
} from './official-alert-provider-kind';

/**
 * The single definition of every environment variable the backend reads:
 * name, type, coercion and default. `configuration.ts` maps the parsed result
 * into the nested application config, CLIs parse the subset they need with
 * `parseEnvSubset`, and `ebalumba-back/.env.example` is checked against this
 * schema by `env.schema.spec.ts`. Blank values count as unset, so `KEY=` in a
 * `.env` file selects the default.
 */

const blankAsUnset = (value: unknown): unknown =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const text = (fallback: string) =>
  z.preprocess(blankAsUnset, z.string().trim().default(fallback));

const requiredText = (name: string) =>
  z.preprocess(
    blankAsUnset,
    z.string({ error: `${name} is required` }).min(1, `${name} is required`),
  );

const flag = (fallback: boolean) =>
  z
    .preprocess(
      (value) =>
        typeof value === 'string'
          ? blankAsUnset(value.trim().toLowerCase())
          : value,
      z.enum(['true', 'false']).default(fallback ? 'true' : 'false'),
    )
    .transform((value) => value === 'true');

const positiveInt = (fallback: number) =>
  z.preprocess(
    blankAsUnset,
    z.coerce.number().int().positive().default(fallback),
  );

const nonNegativeInt = (fallback: number) =>
  z.preprocess(blankAsUnset, z.coerce.number().int().min(0).default(fallback));

const unitFloat = (fallback: number) =>
  z.preprocess(blankAsUnset, z.coerce.number().min(0).max(1).default(fallback));

const oneOf = <const T extends readonly [string, ...string[]]>(
  values: T,
  fallback: T[number],
) =>
  z.preprocess(
    (value) =>
      typeof value === 'string'
        ? blankAsUnset(value.trim().toLowerCase())
        : value,
    z.enum(values).default(fallback),
  );

/** A browser origin: scheme and host with an optional port, nothing after. */
const BROWSER_ORIGIN = /^https?:\/\/[^/\s?#]+$/i;

/**
 * Comma-separated browser origins, e.g. `https://a.example,http://localhost:3000`;
 * `*` alone allows every origin, empty allows none (no CORS headers).
 */
const originList = () =>
  text('').transform((value, ctx): string[] => {
    const origins = value
      .split(',')
      .map((origin) => origin.trim().replace(/\/+$/, ''))
      .filter((origin) => origin.length > 0);
    if (origins.includes('*') && origins.length > 1) {
      ctx.addIssue({
        code: 'custom',
        message: '`*` must be the only entry',
      });
    }
    for (const origin of origins) {
      if (origin !== '*' && !BROWSER_ORIGIN.test(origin)) {
        ctx.addIssue({
          code: 'custom',
          message: `${origin} is not an origin (scheme://host[:port])`,
        });
      }
    }
    return origins;
  });

export const SUPPORTED_AI_PROVIDERS = [
  'gemini',
  'openai',
  'anthropic',
  'ollama',
] as const;
export type AiProviderKind = (typeof SUPPORTED_AI_PROVIDERS)[number];
export const AI_FALLBACK_PROVIDERS = [
  ...SUPPORTED_AI_PROVIDERS,
  'none',
] as const;
export type AiFallbackProviderKind = (typeof AI_FALLBACK_PROVIDERS)[number];
export const OPENAI_REASONING_EFFORTS = [
  'minimal',
  'low',
  'medium',
  'high',
] as const;
export type OpenAiReasoningEffort = (typeof OPENAI_REASONING_EFFORTS)[number];

/** The variable holding the API key of each hosted provider (Ollama has none). */
export const AI_PROVIDER_API_KEY_VARS = {
  gemini: 'AI_GEMINI_API_KEY',
  openai: 'AI_OPENAI_API_KEY',
  anthropic: 'AI_ANTHROPIC_API_KEY',
  ollama: null,
} as const satisfies Record<AiProviderKind, string | null>;
/**
 * Where text embeddings come from: the in-process `@xenova/transformers` model
 * (default, no network) or the OpenAI embeddings API.
 */
export const EMBEDDING_PROVIDER_KINDS = ['local', 'openai'] as const;
export type EmbeddingProviderKind = (typeof EMBEDDING_PROVIDER_KINDS)[number];
export const LOG_LEVEL_NAMES = [
  'error',
  'warn',
  'log',
  'debug',
  'verbose',
] as const;
/** `LOG_LEVEL`: the most detailed level written. */
export type LogLevelName = (typeof LOG_LEVEL_NAMES)[number];
export const LOGGING_FORMATS = ['json', 'plain'] as const;
export type LoggingFormat = (typeof LOGGING_FORMATS)[number];
export const NODE_ENVS = ['development', 'production', 'test'] as const;
export type NodeEnv = (typeof NODE_ENVS)[number];

/** `PORT` when unset: the HTTP port of the API. */
export const DEFAULT_PORT = 4100;

/** `HOST` when unset: a host run listens on the loopback interface only. */
export const DEFAULT_HOST = '127.0.0.1';

/** `SEED_DIR` when unset, relative to the backend root. */
export const DEFAULT_SEED_DIR = './seeds';

/** Field definitions without cross-field rules (so subsets can be picked). */
export const envObjectSchema = z.object({
  NODE_ENV: oneOf(NODE_ENVS, 'development'),
  PORT: positiveInt(DEFAULT_PORT),
  HOST: text(DEFAULT_HOST),
  CORS_ORIGINS: originList(),
  SWAGGER_ENABLED: flag(true),
  DEMO_INGESTION_ENABLED: flag(true),

  LOGGING_FORMAT: oneOf(LOGGING_FORMATS, 'json'),
  LOG_LEVEL: oneOf(LOG_LEVEL_NAMES, 'log'),
  LOG_FILE_PATH: text(''),
  LOG_FILE_MAX_SIZE_MB: positiveInt(20),
  LOG_FILE_MAX_FILES: nonNegativeInt(5),
  LOG_REQUESTS_ENABLED: flag(false),

  POSTGRES_HOST: text('127.0.0.1'),
  POSTGRES_PORT: positiveInt(5433),
  POSTGRES_USER: requiredText('POSTGRES_USER'),
  POSTGRES_PASSWORD: requiredText('POSTGRES_PASSWORD'),
  POSTGRES_DB: requiredText('POSTGRES_DB'),

  PROCESSING_MAX_CONCURRENT: positiveInt(4),
  PROCESSING_MAX_MESSAGE_AGE_MINUTES: positiveInt(30),
  PROCESSING_DETERMINISTIC_FINALIZE_ENABLED: flag(true),
  PROCESSING_FAILED_RETRY_INTERVAL_SEC: positiveInt(10),
  REPLY_CONTEXT_MAX_DEPTH: positiveInt(12),
  REPLY_CONTEXT_MAX_CHARS: positiveInt(12_000),

  SEED_DIR: text(DEFAULT_SEED_DIR),

  REDIS_HOST: text('127.0.0.1'),
  REDIS_PORT: positiveInt(6380),

  TELEGRAM_ENABLED: flag(false),
  TELEGRAM_API_ID: text(''),
  TELEGRAM_API_HASH: text(''),
  TELEGRAM_SESSION: text(''),

  OFFICIAL_ALERT_PROVIDER: oneOf(
    OFFICIAL_ALERT_PROVIDER_KINDS,
    DEFAULT_OFFICIAL_ALERT_PROVIDER,
  ),
  OFFICIAL_ALERT_DEMO_LOOP_SEC: positiveInt(600),
  OFFICIAL_ALERT_WEBHOOK_SECRET: text(''),

  AI_ENABLED: flag(false),
  AI_PROVIDER: oneOf(SUPPORTED_AI_PROVIDERS, 'gemini'),
  AI_MODEL: text(''),
  AI_GEMINI_API_KEY: text(''),
  AI_OPENAI_API_KEY: text(''),
  AI_OPENAI_BASE_URL: z.preprocess(
    blankAsUnset,
    z.url().default('https://api.openai.com/v1'),
  ),
  AI_OPENAI_REASONING_EFFORT: oneOf(OPENAI_REASONING_EFFORTS, 'low'),
  AI_ANTHROPIC_API_KEY: text(''),
  AI_OLLAMA_BASE_URL: z.preprocess(
    blankAsUnset,
    z.url().default('http://127.0.0.1:11435'),
  ),
  AI_TIMEOUT_MS: positiveInt(30_000),
  AI_FALLBACK_PROVIDER: oneOf(AI_FALLBACK_PROVIDERS, 'none'),
  AI_FALLBACK_MODEL: text(''),
  AI_FALLBACK_TIMEOUT_MS: positiveInt(20_000),
  AI_FALLBACK_MAX_CALLS_PER_MINUTE: nonNegativeInt(10),
  AI_FALLBACK_MAX_CALLS_PER_DAY: nonNegativeInt(500),
  AI_MAX_CALLS_PER_MINUTE: nonNegativeInt(20),
  AI_MAX_CALLS_PER_SOURCE_PER_MINUTE: nonNegativeInt(6),
  AI_MAX_CALLS_PER_OFFICIAL_SOURCE_PER_MINUTE: nonNegativeInt(15),
  AI_BUDGET_MAX_WAIT_SEC: nonNegativeInt(90),
  AI_BULK_MAX_CALLS_PER_MINUTE: nonNegativeInt(10),
  AI_CACHING_ENABLED: flag(false),
  AI_CACHE_TTL_SEC: positiveInt(43_200),
  AI_LLM_RESPONSES_LOGGING_ENABLED: flag(false),
  AI_INCLUDE_THINKING_SUMMARIES: oneOf(['auto', 'none'], 'auto'),
  AI_INCLUDE_EVIDENCE_IN_RESPONSE_ENABLED: flag(true),
  AI_LLM_BATCH_WINDOW_SEC: nonNegativeInt(5),
  AI_LLM_BATCH_MAX_SIZE: positiveInt(25),
  AI_AGENT_MAX_STEPS: positiveInt(4),
  AI_EMBEDDING_PROVIDER: oneOf(EMBEDDING_PROVIDER_KINDS, 'local'),
  AI_EMBEDDING_MODEL: text(''),
  AI_EMBEDDING_CACHE_DIR: text(DEFAULT_EMBEDDING_CACHE_DIR),

  LANGSMITH_TRACING: flag(false),
  LANGSMITH_API_KEY: text(''),
  LANGSMITH_PROJECT: text('ebalumba'),
  /** Unset selects the hosted LangSmith service. */
  LANGSMITH_ENDPOINT: z.preprocess(blankAsUnset, z.url().optional()),

  RAG_CAPTURE_ENABLED: flag(true),
  RAG_SHADOW_RETRIEVAL_ENABLED: flag(true),
  RAG_AUTO_RESOLVE_ENABLED: flag(true),
  RAG_CORPUS_BOOTSTRAP_ON_BOOT: flag(true),
  RAG_AUTO_RESOLVE_THRESHOLD: unitFloat(DEFAULT_VECTOR_AUTO_RESOLVE_THRESHOLD),
  RAG_AUTO_IGNORE_THRESHOLD: unitFloat(DEFAULT_VECTOR_AUTO_IGNORE_THRESHOLD),
  RAG_TOP_K: positiveInt(DEFAULT_RAG_TOP_K),
  RAG_RETRIEVAL_MODE: oneOf(RAG_RETRIEVAL_MODES, DEFAULT_RAG_RETRIEVAL_MODE),
  RAG_MIN_VERIFIED_NEIGHBORS: positiveInt(DEFAULT_RAG_MIN_VERIFIED_NEIGHBORS),
  RAG_AUTO_IGNORE_MIN_VERIFIED_NEIGHBORS: positiveInt(
    DEFAULT_RAG_AUTO_IGNORE_MIN_VERIFIED_NEIGHBORS,
  ),
  RAG_MIN_SKELETON_AGREEMENT: unitFloat(DEFAULT_RAG_MIN_SKELETON_AGREEMENT),
  RAG_AUTO_IGNORE_MIN_CLASS_AGREEMENT: unitFloat(
    DEFAULT_RAG_AUTO_IGNORE_MIN_CLASS_AGREEMENT,
  ),
  RAG_WORKER_INTERVAL_SEC: positiveInt(DEFAULT_RAG_WORKER_INTERVAL_SEC),
  RAG_WORKER_BATCH_SIZE: positiveInt(DEFAULT_RAG_WORKER_BATCH_SIZE),
  RAG_WORKER_CONCURRENCY: positiveInt(DEFAULT_RAG_WORKER_CONCURRENCY),

  THREAT_EXPIRATION_CHECK_INTERVAL_SEC: positiveInt(10),
  THREAT_OFFICIAL_ALL_CLEAR_ENABLED: flag(false),
  THREAT_OFFICIAL_ALL_CLEAR_MIN_AGE_SEC: nonNegativeInt(300),

  CODE_REVISION: text(''),
});

export type Env = z.output<typeof envObjectSchema>;
export type EnvKey = keyof Env;

export const ENV_KEYS = Object.keys(envObjectSchema.shape) as EnvKey[];

/** Full schema: field definitions plus the rules that span several fields. */
export const envSchema = envObjectSchema.superRefine((env, ctx) => {
  const primaryKeyVar = AI_PROVIDER_API_KEY_VARS[env.AI_PROVIDER];
  if (env.AI_ENABLED && primaryKeyVar && !env[primaryKeyVar]) {
    ctx.addIssue({
      code: 'custom',
      path: [primaryKeyVar],
      message: `${primaryKeyVar} is required when AI_ENABLED=true and AI_PROVIDER=${env.AI_PROVIDER}`,
    });
  }
  if (env.AI_EMBEDDING_PROVIDER === 'openai' && !env.AI_OPENAI_API_KEY) {
    ctx.addIssue({
      code: 'custom',
      path: ['AI_OPENAI_API_KEY'],
      message:
        'AI_OPENAI_API_KEY is required when AI_EMBEDDING_PROVIDER=openai',
    });
  }
  if (env.LANGSMITH_TRACING && !env.LANGSMITH_API_KEY) {
    ctx.addIssue({
      code: 'custom',
      path: ['LANGSMITH_API_KEY'],
      message: 'LANGSMITH_API_KEY is required when LANGSMITH_TRACING=true',
    });
  }
  if (
    env.OFFICIAL_ALERT_PROVIDER === 'webhook' &&
    env.OFFICIAL_ALERT_WEBHOOK_SECRET.length === 0
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['OFFICIAL_ALERT_WEBHOOK_SECRET'],
      message:
        'OFFICIAL_ALERT_WEBHOOK_SECRET is required when OFFICIAL_ALERT_PROVIDER=webhook',
    });
  }
});

export class InvalidEnvironmentError extends Error {
  constructor(issues: readonly z.core.$ZodIssue[]) {
    super(
      [
        'Invalid environment configuration. Refusing to start.',
        'See ebalumba-back/.env.example for every variable and its default.',
        ...issues.map((issue) => {
          const path = issue.path.length > 0 ? issue.path.join('.') : 'env';
          return `  - ${path}: ${issue.message}`;
        }),
      ].join('\n'),
    );
    this.name = 'InvalidEnvironmentError';
  }
}

type EnvSource = Readonly<Record<string, string | undefined>>;

/** Parses the whole environment; throws `InvalidEnvironmentError`. */
export function parseEnv(source: EnvSource = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new InvalidEnvironmentError(result.error.issues);
  }
  return result.data;
}

/**
 * Parses only the named variables, for CLIs that do not need the whole
 * application (for example no database credentials for an offline eval).
 */
export function parseEnvSubset<const K extends EnvKey>(
  keys: readonly K[],
  source: EnvSource = process.env,
): Pick<Env, K> {
  const mask: Partial<Record<EnvKey, true>> = Object.fromEntries(
    keys.map((key) => [key, true]),
  );
  const result = envObjectSchema.pick(mask).safeParse(source);
  if (!result.success) {
    throw new InvalidEnvironmentError(result.error.issues);
  }
  return result.data;
}
