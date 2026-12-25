/**
 * Opt-in live Gemini check of LLM batching: the claim-linking prompt (the
 * only prompt production batches) sent for two messages in one call.
 * Ordinary `npm test` skips this file unless AI_GEMINI_INTEGRATION_TEST=true.
 *
 *   npm run test:integration
 */
import { ChatModelFactory } from './providers/chat-model.factory';
import { TEST_TRACE } from './testing/trace-capture';
import { LangChainAiModelProvider } from './providers/langchain-ai-model.provider';
import { AiInvocationService } from './invocation/ai-invocation.service';
import { LlmBatchCoordinator } from './batch/llm-batch.coordinator';
import { LlmCallLogger } from './logging/llm-call.logger';
import { AppConfig } from '../common/config/app-config.service';
import { claimLinkingPrompt } from './prompts/claim-linking.prompt';
import { AiModelFactory } from './factories/ai-model.factory';
import type { ClaimLinkingInput } from './prompts/claim-linking.prompt';
import {
  geminiTestEnv,
  SKIP_REASONS,
} from '../common/config/integration-test-env';
import { describeWhen } from '../common/testing/describe-when';
import type { AiBudgetService } from './budget/ai-budget.service';

const geminiEnv = geminiTestEnv('AI_GEMINI_INTEGRATION_TEST');
const enabled = geminiEnv.enabled;

function claimInput(text: string, regionId: string): ClaimLinkingInput {
  const lower = text.toLowerCase();
  const threatStart = lower.indexOf('storm cell');
  const locationStart = lower.indexOf('port aldin');
  return {
    currentMessage: { text, publishedAt: '2026-09-19T10:00:00.000Z' },
    replyContextChain: [],
    trustedContext: {
      defaultRegionId: null,
      sourceId: 'source-1',
      threatMentions: [
        {
          text: 'storm cell',
          start: threatStart,
          end: threatStart + 'storm cell'.length,
          kind: 'THREAT',
          action: 'START',
          threatType: 'STORM',
        },
      ],
      locationMentions: [
        {
          text: 'port aldin',
          start: locationStart,
          end: locationStart + 'port aldin'.length,
          resolvedRegionId: regionId,
          role: 'TARGET',
          candidates: [
            {
              regionId,
              regionName: 'Port Aldin',
              regionType: 'COMMUNITY',
              stateName: 'Southport',
            },
          ],
        },
      ],
      allowedRegionIds: [regionId],
      ambiguousLocationCandidates: [],
    },
  };
}

function createLiveCoordinator(): {
  coordinator: LlmBatchCoordinator;
  providerCalls: jest.SpyInstance;
} {
  const appConfig = {
    ai: {
      enabled: () => true,
      model: () => geminiEnv.model,
      geminiApiKey: () => geminiEnv.apiKey,
      timeoutMs: () => 60_000,
      cachingEnabled: () => false,
      includeEvidenceInResponse: () => true,
      includeThinkingSummaries: () => 'none' as const,
      llmResponsesLoggingEnabled: () => false,
      llmBatchWindowMs: () => 50,
      llmBatchMaxSize: () => 25,
      maxCallsPerMinute: () => 100,
      maxCallsPerSourcePerMinute: () => 100,
    },
  } as unknown as AppConfig;
  const gemini = new LangChainAiModelProvider(
    {
      kind: 'gemini',
      model: geminiEnv.model,
      apiKey: geminiEnv.apiKey,
      baseUrl: null,
      reasoningEffort: null,
      thinkingSummaries: 'none',
    },
    new ChatModelFactory(),
  );
  const providerCalls = jest.spyOn(gemini, 'generateStructured');
  const budget = {
    canCall: () => true,
    acquire: async () => 0,
    record: () => undefined,
    tryAcquireFallback: () => false,
  } as unknown as AiBudgetService;
  const invocation = new AiInvocationService(
    {
      getPrimary: () => gemini,
      getFallback: () => null,
    } as unknown as AiModelFactory,
    appConfig,
    {
      buildKey: () => 'unused',
      get: async () => null,
      set: async () => undefined,
      del: async () => undefined,
    } as never,
    new LlmCallLogger(appConfig),
    budget,
  );
  const coordinator = new LlmBatchCoordinator(invocation, appConfig, budget, {
    getPrimary: () => gemini,
    getFallback: () => null,
  } as unknown as AiModelFactory);
  return { coordinator, providerCalls };
}

describeWhen(enabled, SKIP_REASONS.geminiIntegration)(
  'Gemini LLM batch integration',
  () => {
    const portAldin = 'ec4ac1d2-9173-4ff1-8232-f384d2ad2526';

    it('answers two claim-linking requests with one provider call', async () => {
      const { coordinator, providerCalls } = createLiveCoordinator();
      const [first, second] = await Promise.all([
        coordinator.invoke({
          trace: TEST_TRACE,
          prompt: claimLinkingPrompt,
          input: claimInput('Storm cell heading toward Port Aldin', portAldin),
          normalizedText: 'storm cell heading toward port aldin',
        }),
        coordinator.invoke({
          trace: TEST_TRACE,
          prompt: claimLinkingPrompt,
          input: claimInput('Storm cell on course for Port Aldin', portAldin),
          normalizedText: 'storm cell on course for port aldin',
        }),
      ]);

      // One call carried both items, and each request got its own result
      // from that call.
      expect(providerCalls).toHaveBeenCalledTimes(1);
      const [request] = providerCalls.mock.calls[0] as [
        { messages: Array<{ content: string }> },
      ];
      const human = JSON.parse(request.messages.at(-1)?.content ?? '{}') as {
        items?: unknown[];
      };
      expect(human.items).toHaveLength(2);
      expect(first.llmCallId).toBe(second.llmCallId);

      // A request alone in its window is sent as a plain call.
      await coordinator.invoke({
        trace: TEST_TRACE,
        prompt: claimLinkingPrompt,
        input: claimInput('Storm cell heading toward Port Aldin', portAldin),
        normalizedText: 'storm cell heading toward port aldin',
      });
      expect(providerCalls).toHaveBeenCalledTimes(2);
      const [soloRequest] = providerCalls.mock.calls[1] as [
        { messages: Array<{ content: string }> },
      ];
      expect(soloRequest.messages.at(-1)?.content).not.toContain('requestId');
    }, 90_000);
  },
);
