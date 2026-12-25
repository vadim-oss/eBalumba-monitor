import { type Env, parseEnv } from './env.schema';
import { DEFAULT_EMBEDDING_MODELS } from '../../rag/rag.constants';
import { exportLangSmithEnvironment } from './langsmith-environment';

/**
 * Nested application config built from the parsed environment. Every value,
 * type and default comes from `env.schema.ts`; this file only shapes it.
 */
export function buildConfiguration(env: Env) {
  return {
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    host: env.HOST,
    corsOrigins: env.CORS_ORIGINS,
    swaggerEnabled: env.SWAGGER_ENABLED,
    demoIngestionEnabled: env.DEMO_INGESTION_ENABLED,
    db: {
      host: env.POSTGRES_HOST,
      port: env.POSTGRES_PORT,
      user: env.POSTGRES_USER,
      password: env.POSTGRES_PASSWORD,
      name: env.POSTGRES_DB,
    },
    redis: {
      host: env.REDIS_HOST,
      port: env.REDIS_PORT,
    },
    officialAlert: {
      provider: env.OFFICIAL_ALERT_PROVIDER,
      demoLoopSec: env.OFFICIAL_ALERT_DEMO_LOOP_SEC,
      webhookSecret: env.OFFICIAL_ALERT_WEBHOOK_SECRET,
    },
    ai: aiConfiguration(env),
    tracing: {
      enabled: env.LANGSMITH_TRACING,
      apiKey: env.LANGSMITH_API_KEY,
      project: env.LANGSMITH_PROJECT,
      endpoint: env.LANGSMITH_ENDPOINT ?? null,
    },
    rag: ragConfiguration(env),
    telegram: {
      enabled: env.TELEGRAM_ENABLED,
      apiId: env.TELEGRAM_API_ID,
      apiHash: env.TELEGRAM_API_HASH,
      session: env.TELEGRAM_SESSION,
    },
    processing: {
      maxConcurrent: env.PROCESSING_MAX_CONCURRENT,
      maxMessageAgeMinutes: env.PROCESSING_MAX_MESSAGE_AGE_MINUTES,
      deterministicFinalizeEnabled:
        env.PROCESSING_DETERMINISTIC_FINALIZE_ENABLED,
      failedRetryIntervalSec: env.PROCESSING_FAILED_RETRY_INTERVAL_SEC,
      replyContextMaxDepth: env.REPLY_CONTEXT_MAX_DEPTH,
      replyContextMaxChars: env.REPLY_CONTEXT_MAX_CHARS,
    },
    threatExpiration: {
      checkIntervalSec: env.THREAT_EXPIRATION_CHECK_INTERVAL_SEC,
    },
    officialAllClear: {
      enabled: env.THREAT_OFFICIAL_ALL_CLEAR_ENABLED,
      minAgeSec: env.THREAT_OFFICIAL_ALL_CLEAR_MIN_AGE_SEC,
    },
    logging: {
      format: env.LOGGING_FORMAT,
      level: env.LOG_LEVEL,
      requestsEnabled: env.LOG_REQUESTS_ENABLED,
      // Empty = stdout only; relative paths resolve from the backend root.
      filePath: env.LOG_FILE_PATH,
      fileMaxSizeMb: env.LOG_FILE_MAX_SIZE_MB,
      fileMaxFiles: env.LOG_FILE_MAX_FILES,
    },
    seed: {
      dir: env.SEED_DIR,
    },
    codeRevision: env.CODE_REVISION,
  };
}

function aiConfiguration(env: Env) {
  return {
    enabled: env.AI_ENABLED,
    provider: env.AI_PROVIDER,
    model: env.AI_MODEL,
    geminiApiKey: env.AI_GEMINI_API_KEY,
    fallbackProvider: env.AI_FALLBACK_PROVIDER,
    fallbackModel: env.AI_FALLBACK_MODEL,
    openaiApiKey: env.AI_OPENAI_API_KEY,
    openaiBaseUrl: env.AI_OPENAI_BASE_URL,
    openaiReasoningEffort: env.AI_OPENAI_REASONING_EFFORT,
    anthropicApiKey: env.AI_ANTHROPIC_API_KEY,
    ollamaBaseUrl: env.AI_OLLAMA_BASE_URL,
    fallbackTimeoutMs: env.AI_FALLBACK_TIMEOUT_MS,
    fallbackMaxCallsPerMinute: env.AI_FALLBACK_MAX_CALLS_PER_MINUTE,
    fallbackMaxCallsPerDay: env.AI_FALLBACK_MAX_CALLS_PER_DAY,
    timeoutMs: env.AI_TIMEOUT_MS,
    maxCallsPerMinute: env.AI_MAX_CALLS_PER_MINUTE,
    maxCallsPerSourcePerMinute: env.AI_MAX_CALLS_PER_SOURCE_PER_MINUTE,
    maxCallsPerOfficialSourcePerMinute:
      env.AI_MAX_CALLS_PER_OFFICIAL_SOURCE_PER_MINUTE,
    bulkMaxCallsPerMinute: env.AI_BULK_MAX_CALLS_PER_MINUTE,
    budgetMaxWaitSec: env.AI_BUDGET_MAX_WAIT_SEC,
    cachingEnabled: env.AI_CACHING_ENABLED,
    cacheTtlSec: env.AI_CACHE_TTL_SEC,
    llmResponsesLoggingEnabled: env.AI_LLM_RESPONSES_LOGGING_ENABLED,
    includeThinkingSummaries: env.AI_INCLUDE_THINKING_SUMMARIES,
    includeEvidenceInResponse: env.AI_INCLUDE_EVIDENCE_IN_RESPONSE_ENABLED,
    llmBatchWindowSec: env.AI_LLM_BATCH_WINDOW_SEC,
    llmBatchMaxSize: env.AI_LLM_BATCH_MAX_SIZE,
    agentMaxSteps: env.AI_AGENT_MAX_STEPS,
    embeddingProvider: env.AI_EMBEDDING_PROVIDER,
    embeddingModel:
      env.AI_EMBEDDING_MODEL ||
      DEFAULT_EMBEDDING_MODELS[env.AI_EMBEDDING_PROVIDER],
    embeddingCacheDir: env.AI_EMBEDDING_CACHE_DIR,
  };
}

function ragConfiguration(env: Env) {
  return {
    captureEnabled: env.RAG_CAPTURE_ENABLED,
    shadowRetrievalEnabled: env.RAG_SHADOW_RETRIEVAL_ENABLED,
    autoResolveEnabled: env.RAG_AUTO_RESOLVE_ENABLED,
    corpusBootstrapOnBoot: env.RAG_CORPUS_BOOTSTRAP_ON_BOOT,
    vectorAutoResolveThreshold: env.RAG_AUTO_RESOLVE_THRESHOLD,
    topK: env.RAG_TOP_K,
    retrievalMode: env.RAG_RETRIEVAL_MODE,
    minVerifiedNeighbors: env.RAG_MIN_VERIFIED_NEIGHBORS,
    minSkeletonAgreement: env.RAG_MIN_SKELETON_AGREEMENT,
    vectorAutoIgnoreThreshold: env.RAG_AUTO_IGNORE_THRESHOLD,
    autoIgnoreMinVerifiedNeighbors: env.RAG_AUTO_IGNORE_MIN_VERIFIED_NEIGHBORS,
    autoIgnoreMinClassAgreement: env.RAG_AUTO_IGNORE_MIN_CLASS_AGREEMENT,
    workerIntervalSec: env.RAG_WORKER_INTERVAL_SEC,
    workerBatchSize: env.RAG_WORKER_BATCH_SIZE,
    workerConcurrency: env.RAG_WORKER_CONCURRENCY,
  };
}

export type AppConfigShape = ReturnType<typeof buildConfiguration>;

/** Parses `source` (default `process.env`) and builds the nested config. */
export function loadConfiguration(
  source: Readonly<Record<string, string | undefined>> = process.env,
): AppConfigShape {
  return buildConfiguration(parseEnv(source));
}

/**
 * `ConfigModule` loader: runs after `.env` has been merged into `process.env`.
 * It is also the one place that writes the validated LangSmith settings back
 * into `process.env`, where LangChain's tracer reads them.
 */
const configuration = (): AppConfigShape => {
  const config = loadConfiguration();
  exportLangSmithEnvironment(config.tracing);
  return config;
};

export default configuration;
