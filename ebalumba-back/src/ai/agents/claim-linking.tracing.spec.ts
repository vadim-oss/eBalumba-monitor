import { Logger } from '@nestjs/common';
import type { BaseMessage } from '@langchain/core/messages';
import type { AppConfig } from '../../common/config/app-config.service';
import { MessageClass, MessageDecision, SourceType } from '../../common/enums';
import type { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { ProcessingState } from '../../processing/state/processing-state';
import { LlmBatchCoordinator } from '../batch/llm-batch.coordinator';
import type { AiBudgetService } from '../budget/ai-budget.service';
import type { AiCacheService } from '../cache/ai-cache.service';
import type { AiModelFactory } from '../factories/ai-model.factory';
import { AiInvocationService } from '../invocation/ai-invocation.service';
import type { LlmCallLogger } from '../logging/llm-call.logger';
import { CLAIM_LINKING_PROMPT_VERSION } from '../prompts/claim-linking.prompt';
import { LangChainAiModelProvider } from '../providers/langchain-ai-model.provider';
import {
  ScriptedChatModel,
  structuredToolReply,
} from '../testing/scripted-chat-model';
import { TraceCapture } from '../testing/trace-capture';
import { ClaimLinker } from './claim-linker';

const NOTHING_TO_LINK = {
  decision: MessageDecision.NON_ACTIONABLE,
  messageClass: MessageClass.OTHER,
  decisionConfidence: 0.9,
  claims: [],
  unknownMentions: [],
  evidence: 'No hazard mentioned.',
};

/** Answers a single request directly and a batch with one result per item. */
function answer(messages: BaseMessage[]) {
  const human = messages[messages.length - 1];
  const text = typeof human.content === 'string' ? human.content : '';
  const requestIds = [...text.matchAll(/"requestId":"([^"]+)"/g)].map(
    (match) => match[1],
  );
  return structuredToolReply(
    requestIds.length === 0
      ? NOTHING_TO_LINK
      : {
          results: requestIds.map((requestId) => ({
            requestId,
            result: NOTHING_TO_LINK,
          })),
        },
  );
}

function stateOf(
  id: string,
  sourceId: string,
  sourceType: SourceType,
): ProcessingState {
  const state = new ProcessingState({
    id,
    sourceId,
    text: 'Crews are restocking sandbags at the depot',
  } as RawMessage);
  state.normalization.text = state.message.raw.text.toLocaleLowerCase('en');
  state.message.sourceType = sourceType;
  return state;
}

function harness() {
  const capture = new TraceCapture();
  const chat = new ScriptedChatModel(answer, { callbacks: [capture] });
  const provider = new LangChainAiModelProvider(
    {
      kind: 'openai',
      model: 'gpt-5-mini',
      apiKey: 'test-key',
      baseUrl: null,
      reasoningEffort: null,
      thinkingSummaries: 'none',
    },
    { create: () => chat },
  );
  const models = {
    getPrimary: () => provider,
    getFallback: () => null,
  } as unknown as AiModelFactory;
  const appConfig = {
    ai: {
      timeoutMs: () => 5000,
      fallbackTimeoutMs: () => 5000,
      cachingEnabled: () => false,
      includeEvidenceInResponse: () => true,
      includeThinkingSummaries: () => 'none',
      llmBatchWindowMs: () => 20,
      llmBatchMaxSize: () => 25,
    },
  } as unknown as AppConfig;
  const budget = {
    acquire: jest.fn(async () => 0),
    tryAcquireFallback: () => false,
  } as unknown as AiBudgetService;
  const invocation = new AiInvocationService(
    models,
    appConfig,
    { buildKey: () => 'cache-key' } as unknown as AiCacheService,
    { log: jest.fn() } as unknown as LlmCallLogger,
    budget,
  );
  const coordinator = new LlmBatchCoordinator(
    invocation,
    appConfig,
    budget,
    models,
  );
  return { agent: new ClaimLinker(coordinator), capture };
}

describe('ClaimLinker tracing', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('runs the chat model with the tags and metadata of its message', async () => {
    const { agent, capture } = harness();

    await agent.understand(stateOf('raw-1', 'source-1', SourceType.TELEGRAM));

    expect(capture.chatModelRuns).toHaveLength(1);
    const [run] = capture.chatModelRuns;
    expect(run.tags).toEqual(
      expect.arrayContaining(['understanding', 'telegram', 'claim-linking']),
    );
    expect(run.metadata).toMatchObject({
      rawMessageId: 'raw-1',
      sourceId: 'source-1',
      sourceKind: 'telegram',
      promptId: 'claim-linking',
      promptVersion: CLAIM_LINKING_PROMPT_VERSION,
      provider: 'openai',
      model: 'gpt-5-mini',
      batchSize: 1,
    });
  });

  it('lists every message of a batched call in one chat model run', async () => {
    const { agent, capture } = harness();

    await Promise.all([
      agent.understand(stateOf('raw-1', 'source-1', SourceType.TELEGRAM)),
      agent.understand(stateOf('raw-2', 'source-2', SourceType.HTTP_API)),
    ]);

    expect(capture.chatModelRuns).toHaveLength(1);
    const [run] = capture.chatModelRuns;
    expect(run.tags).toEqual(
      expect.arrayContaining([
        'understanding',
        'telegram',
        'http_api',
        'claim-linking',
      ]),
    );
    expect(run.metadata).toMatchObject({
      rawMessageIds: ['raw-1', 'raw-2'],
      sourceIds: ['source-1', 'source-2'],
      sourceKinds: ['telegram', 'http_api'],
      promptId: 'claim-linking',
      provider: 'openai',
      model: 'gpt-5-mini',
      batchSize: 2,
    });
    expect(run.metadata).not.toHaveProperty('rawMessageId');
  });
});
