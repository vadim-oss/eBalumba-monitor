import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfigShape } from './configuration';
import type { OfficialAlertProviderKind } from './official-alert-provider-kind';
import type {
  AiFallbackProviderKind,
  AiProviderKind,
  EmbeddingProviderKind,
  LogLevelName,
  LoggingFormat,
  NodeEnv,
  OpenAiReasoningEffort,
} from './env.schema';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  EMBEDDING_PROVIDER_NAMES,
  type RagRetrievalMode,
} from '../../rag/rag.constants';

@Injectable()
export class AppConfig {
  constructor(private readonly config: ConfigService<AppConfigShape, true>) {}

  /** `production` hides internal error details from HTTP responses. */
  readonly nodeEnv = (): NodeEnv => this.get('nodeEnv');
  readonly port = (): number => this.get('port');
  /** Interface the HTTP server binds: loopback for a host run, `0.0.0.0` in the container. */
  readonly host = (): string => this.get('host');
  /** Revision recorded in evaluation reports; empty = unknown. */
  readonly codeRevision = (): string => this.get('codeRevision');
  /** Browser origins allowed by CORS; `['*']` = any, empty = none. */
  readonly corsOrigins = (): readonly string[] => this.get('corsOrigins');
  /** Serve the Swagger UI and OpenAPI document under `/docs`. */
  readonly swaggerEnabled = (): boolean => this.get('swaggerEnabled');
  /** Mount the demo ingestion routes (`/demo/messages`); false answers 404. */
  readonly demoIngestionEnabled = (): boolean =>
    this.get('demoIngestionEnabled');

  readonly db = {
    host: (): string => this.get('db.host'),
    port: (): number => this.get('db.port'),
    user: (): string => this.get('db.user'),
    password: (): string => this.get('db.password'),
    name: (): string => this.get('db.name'),
  };

  readonly redis = {
    host: (): string => this.get('redis.host'),
    port: (): number => this.get('redis.port'),
  };

  readonly officialAlert = {
    provider: (): OfficialAlertProviderKind =>
      this.get('officialAlert.provider'),
    /** Length of one demo timeline loop; the timeline restarts after it. */
    demoLoopSec: (): number => this.get('officialAlert.demoLoopSec'),
    /** Shared HMAC secret of the webhook provider; empty when unused. */
    webhookSecret: (): string => this.get('officialAlert.webhookSecret'),
  };

  readonly ai = {
    enabled: (): boolean => this.get('ai.enabled'),
    provider: (): AiProviderKind => this.get('ai.provider'),
    /** Primary model; empty selects the provider's default model. */
    model: (): string => this.get('ai.model'),
    geminiApiKey: (): string => this.get('ai.geminiApiKey'),
    /** `none` disables the fallback model. */
    fallbackProvider: (): AiFallbackProviderKind =>
      this.get('ai.fallbackProvider'),
    /** Fallback model; empty selects the provider's default model. */
    fallbackModel: (): string => this.get('ai.fallbackModel'),
    openaiApiKey: (): string => this.get('ai.openaiApiKey'),
    openaiBaseUrl: (): string => this.get('ai.openaiBaseUrl'),
    openaiReasoningEffort: (): OpenAiReasoningEffort =>
      this.get('ai.openaiReasoningEffort'),
    anthropicApiKey: (): string => this.get('ai.anthropicApiKey'),
    ollamaBaseUrl: (): string => this.get('ai.ollamaBaseUrl'),
    fallbackTimeoutMs: (): number => this.get('ai.fallbackTimeoutMs'),
    fallbackMaxCallsPerMinute: (): number =>
      this.get('ai.fallbackMaxCallsPerMinute'),
    fallbackMaxCallsPerDay: (): number => this.get('ai.fallbackMaxCallsPerDay'),
    timeoutMs: (): number => this.get('ai.timeoutMs'),
    maxCallsPerMinute: (): number => this.get('ai.maxCallsPerMinute'),
    maxCallsPerSourcePerMinute: (): number =>
      this.get('ai.maxCallsPerSourcePerMinute'),
    maxCallsPerOfficialSourcePerMinute: (): number =>
      this.get('ai.maxCallsPerOfficialSourcePerMinute'),
    bulkMaxCallsPerMinute: (): number => this.get('ai.bulkMaxCallsPerMinute'),
    budgetMaxWaitMs: (): number => this.get('ai.budgetMaxWaitSec') * 1000,
    cachingEnabled: (): boolean => this.get('ai.cachingEnabled'),
    cacheTtlSec: (): number => this.get('ai.cacheTtlSec'),
    llmResponsesLoggingEnabled: (): boolean =>
      this.get('ai.llmResponsesLoggingEnabled'),
    includeThinkingSummaries: (): 'auto' | 'none' =>
      this.get('ai.includeThinkingSummaries'),
    includeEvidenceInResponse: (): boolean =>
      this.get('ai.includeEvidenceInResponse'),
    llmBatchWindowMs: (): number => this.get('ai.llmBatchWindowSec') * 1000,
    llmBatchMaxSize: (): number => this.get('ai.llmBatchMaxSize'),
    /** Model calls the ambiguity agent may make for one candidate group. */
    agentMaxSteps: (): number => this.get('ai.agentMaxSteps'),
    embeddingProvider: (): EmbeddingProviderKind =>
      this.get('ai.embeddingProvider'),
    /** Name stored with every vector and required by retrieval. */
    embeddingProviderName: (): string =>
      EMBEDDING_PROVIDER_NAMES[this.get('ai.embeddingProvider')],
    /** `AI_EMBEDDING_MODEL`, or the embedding provider's default model. */
    embeddingModel: (): string => this.get('ai.embeddingModel'),
    /** Fixed by the pgvector column; changing it needs a schema change. */
    embeddingDimensions: (): number => DEFAULT_EMBEDDING_DIMENSIONS,
    embeddingCacheDir: (): string => this.get('ai.embeddingCacheDir'),
  };

  readonly rag = {
    captureEnabled: (): boolean => this.get('rag.captureEnabled'),
    shadowRetrievalEnabled: (): boolean =>
      this.get('rag.shadowRetrievalEnabled'),
    autoResolveEnabled: (): boolean => this.get('rag.autoResolveEnabled'),
    corpusBootstrapOnBoot: (): boolean => this.get('rag.corpusBootstrapOnBoot'),
    vectorAutoResolveThreshold: (): number =>
      this.get('rag.vectorAutoResolveThreshold'),
    topK: (): number => this.get('rag.topK'),
    /** How Local RAG retrieves neighbours (`vector` or `hybrid`). */
    retrievalMode: (): RagRetrievalMode => this.get('rag.retrievalMode'),
    minVerifiedNeighbors: (): number => this.get('rag.minVerifiedNeighbors'),
    minSkeletonAgreement: (): number => this.get('rag.minSkeletonAgreement'),
    vectorAutoIgnoreThreshold: (): number =>
      this.get('rag.vectorAutoIgnoreThreshold'),
    autoIgnoreMinVerifiedNeighbors: (): number =>
      this.get('rag.autoIgnoreMinVerifiedNeighbors'),
    autoIgnoreMinClassAgreement: (): number =>
      this.get('rag.autoIgnoreMinClassAgreement'),
    workerIntervalSec: (): number => this.get('rag.workerIntervalSec'),
    workerIntervalMs: (): number => this.rag.workerIntervalSec() * 1000,
    workerBatchSize: (): number => this.get('rag.workerBatchSize'),
    workerConcurrency: (): number => this.get('rag.workerConcurrency'),
  };

  readonly telegram = {
    enabled: (): boolean => this.get('telegram.enabled'),
    apiId: (): string => this.get('telegram.apiId'),
    apiHash: (): string => this.get('telegram.apiHash'),
    session: (): string => this.get('telegram.session'),
  };

  /** Cadence of the threat and info event expiration passes. */
  readonly threatExpiration = {
    checkIntervalMs: (): number =>
      this.get('threatExpiration.checkIntervalSec') * 1000,
  };

  readonly processing = {
    maxConcurrent: (): number => this.get('processing.maxConcurrent'),
    /**
     * Freshness window: LIVE messages older than this get no LLM call or
     * retry; Telegram backfills and the startup reply reconciliation look
     * back this far.
     */
    maxMessageAgeMs: (): number =>
      this.get('processing.maxMessageAgeMinutes') * 60_000,
    /**
     * Free text whose deterministic claims pass the claim gate is finalized
     * without Local RAG or the LLM.
     */
    deterministicFinalizeEnabled: (): boolean =>
      this.get('processing.deterministicFinalizeEnabled'),
    /** Interval of the failed-message retry pass. */
    failedRetryIntervalMs: (): number =>
      this.get('processing.failedRetryIntervalSec') * 1000,
    /** Reply ancestors loaded as context for one message, any source type. */
    replyContextMaxDepth: (): number =>
      this.get('processing.replyContextMaxDepth'),
    /** Characters of reply context for one message, any source type. */
    replyContextMaxChars: (): number =>
      this.get('processing.replyContextMaxChars'),
  };

  readonly officialAllClear = {
    enabled: (): boolean => this.get('officialAllClear.enabled'),
    minAgeSec: (): number => this.get('officialAllClear.minAgeSec'),
  };

  readonly logging = {
    format: (): LoggingFormat => this.get('logging.format'),
    level: (): LogLevelName => this.get('logging.level'),
    requestsEnabled: (): boolean => this.get('logging.requestsEnabled'),
    filePath: (): string => this.get('logging.filePath'),
    fileMaxBytes: (): number => this.get('logging.fileMaxSizeMb') * 1024 * 1024,
    fileMaxFiles: (): number => this.get('logging.fileMaxFiles'),
  };

  readonly seed = {
    dir: (): string => this.get('seed.dir'),
  };

  private get<const K extends TypedConfigPath>(path: K): TypedConfigValue<K> {
    return this.config.get(path, { infer: true });
  }
}

type Join<K, P> = K extends string
  ? P extends string
    ? `${K}.${P}`
    : never
  : never;

type NestedPaths<T> = {
  [K in keyof T & string]: T[K] extends object
    ? T[K] extends readonly unknown[]
      ? K
      : K | Join<K, NestedPaths<T[K]>>
    : K;
}[keyof T & string];

type NestedValue<T, P extends string> = P extends keyof T
  ? T[P]
  : P extends `${infer K}.${infer Rest}`
    ? K extends keyof T
      ? NestedValue<T[K], Rest>
      : never
    : never;

type TypedConfigPath = NestedPaths<AppConfigShape>;
type TypedConfigValue<P extends TypedConfigPath> = NestedValue<
  AppConfigShape,
  P
>;
