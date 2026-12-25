import { Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../../common/config/app-config.service';
import { serializeError } from '../../common/logging/error-serialize';
import { truncateForLog } from '../../common/logging/truncate.util';
import { classifyLlmError } from './classify-llm-error';
import { redactSensitive } from '../../common/logging/redact-sensitive';
import type {
  ChatMessage,
  LlmTokenUsage,
} from '../interfaces/ai-model.provider';

const MAX_MESSAGE_CHARS = 4000;
const MAX_SCHEMA_CHARS = 2000;
const MAX_RAW_CHARS = 4000;

export interface LlmCallLogInput {
  llmCallId: string;
  provider: string;
  model: string;
  promptId: string;
  promptVersion: number;
  messages: ChatMessage[];
  responseSchema: unknown;
  generationParameters: unknown;
  timeoutMs: number;
  durationMs: number;
  cacheKey: string;
  cacheHit: boolean;
  cacheStatus: 'disabled' | 'hit' | 'miss';
  success: boolean;
  parsed?: unknown;
  evidence?: string | null;
  thinkingSummary?: string | null;
  rawMessage?: unknown;
  finishReason?: string | null;
  usage?: LlmTokenUsage | null;
  error?: unknown;
  batchId?: string;
  batchSize?: number;
  requestIds?: string[];
  queueWaitMs?: number;
  llmDurationMs?: number;
}

@Injectable()
export class LlmCallLogger {
  private readonly logger = new Logger(LlmCallLogger.name);

  constructor(private readonly appConfig: AppConfig) {}

  log(input: LlmCallLogInput): void {
    const errorClass = input.error ? classifyLlmError(input.error) : null;
    const batchFields = batchLogFields(input);
    this.logger.log(
      JSON.stringify({
        event: 'llm_call_summary',
        ...callIdentity(input),
        durationMs: input.durationMs,
        llmDurationMs: input.llmDurationMs ?? input.durationMs,
        success: input.success,
        cacheHit: input.cacheHit,
        cacheStatus: input.cacheStatus,
        usage: input.usage ?? null,
        finishReason: input.finishReason ?? null,
        errorClass,
        ...batchFields,
      }),
    );

    if (!this.appConfig.ai.llmResponsesLoggingEnabled()) {
      return;
    }

    this.logger.log(
      JSON.stringify({
        event: 'llm_request_response',
        ...callIdentity(input),
        ...requestFields(input),
        cacheKey: input.cacheKey,
        cacheHit: input.cacheHit,
        cacheStatus: input.cacheStatus,
        ...responseFields(input),
        error: input.error
          ? redactSensitive(serializeError(input.error))
          : null,
        errorClass,
        ...batchFields,
        llmDurationMs: input.llmDurationMs ?? input.durationMs,
      }),
    );
  }
}

function callIdentity(input: LlmCallLogInput) {
  return {
    llmCallId: input.llmCallId,
    provider: input.provider,
    model: input.model,
    promptId: input.promptId,
    promptVersion: input.promptVersion,
  };
}

function batchLogFields(input: LlmCallLogInput) {
  return {
    batchId: input.batchId ?? null,
    batchSize: input.batchSize ?? null,
    requestIds: input.requestIds ?? null,
    queueWaitMs: input.queueWaitMs ?? null,
  };
}

function requestFields(input: LlmCallLogInput) {
  const system = input.messages.find((message) => message.role === 'system');
  const human = input.messages.find((message) => message.role === 'human');
  return {
    systemMessage: truncateForLog(system?.content ?? '', MAX_MESSAGE_CHARS),
    humanMessage: truncateForLog(human?.content ?? '', MAX_MESSAGE_CHARS),
    responseSchema: truncateForLog(input.responseSchema, MAX_SCHEMA_CHARS),
    generationParameters: redactSensitive(input.generationParameters),
    timeoutMs: input.timeoutMs,
    durationMs: input.durationMs,
  };
}

function responseFields(input: LlmCallLogInput) {
  return {
    parsedStructuredResponse: redactSensitive(input.parsed ?? null),
    evidence: input.evidence ?? null,
    thinkingSummary: truncateForLog(
      input.thinkingSummary ?? '',
      MAX_MESSAGE_CHARS,
    ),
    rawAiMessage: truncateForLog(
      redactSensitive(input.rawMessage ?? null),
      MAX_RAW_CHARS,
    ),
    finishReason: input.finishReason ?? null,
    usage: input.usage ?? null,
  };
}
