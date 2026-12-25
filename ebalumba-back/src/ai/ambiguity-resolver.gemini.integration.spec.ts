/**
 * Opt-in live Gemini check of the tool-calling ambiguity agent. Ordinary
 * `npm test` skips this file. Run all `*.integration.spec.ts` files without
 * leaking the flag into your shell:
 *
 *   npm run test:integration
 *
 * Requires AI_GEMINI_API_KEY (and optionally AI_MODEL) in the shell environment.
 * The tools answer from a small in-memory catalogue, so no database is needed.
 */
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import type { AppConfig } from '../common/config/app-config.service';
import {
  geminiTestEnv,
  SKIP_REASONS,
} from '../common/config/integration-test-env';
import { describeWhen } from '../common/testing/describe-when';
import type { RawMessage } from '../ingestion/entities/raw-message.entity';
import { ProcessingState } from '../processing/state/processing-state';
import { AmbiguityResolverAgent } from './agents/ambiguity-resolver.agent';
import type { AiBudgetService } from './budget/ai-budget.service';
import type { LlmCallLogger } from './logging/llm-call.logger';
import { ChatModelFactory } from './providers/chat-model.factory';
import type { AmbiguityAgentToolbox } from './tools/ambiguity-agent.toolbox';
import {
  MILLBROOK_EASTMARCH,
  MILLBROOK_HIGHMOOR,
  MILLBROOK_WESTHAVEN,
} from './tools/testing/region-fixtures';

const WESTHAVEN_MILLBROOK = MILLBROOK_WESTHAVEN.regionId;

const MILLBROOK_CANDIDATES = [
  MILLBROOK_WESTHAVEN,
  MILLBROOK_EASTMARCH,
  MILLBROOK_HIGHMOOR,
].map(({ regionId, code, name, stateName }) => ({
  origin: 'ALIAS',
  alias: { id: `alias-${code}`, phrase: 'Millbrook', kind: 'SETTLEMENT' },
  region: { id: regionId, name, code, districtName: `${name} District` },
  community: null,
  state: { name: stateName },
  normalizedPhrase: 'millbrook',
  firstToken: 'millbrook',
}));

const geminiEnv = geminiTestEnv('AI_GEMINI_INTEGRATION_TEST');
const enabled = geminiEnv.enabled;

describeWhen(enabled, SKIP_REASONS.geminiIntegration)(
  'Gemini ambiguity agent integration',
  () => {
    it('selects the Millbrook of the source default state', async () => {
      const appConfig = {
        ai: {
          provider: () => 'gemini',
          model: () => geminiEnv.model,
          geminiApiKey: () => geminiEnv.apiKey,
          agentMaxSteps: () => 4,
          timeoutMs: () => 30_000,
          includeEvidenceInResponse: () => true,
          includeThinkingSummaries: () => 'none',
        },
      } as unknown as AppConfig;
      const sourceProfile = tool(
        () =>
          JSON.stringify({
            name: 'Westhaven Watch',
            isOfficial: false,
            defaultRegion: { name: 'Westhaven', type: 'STATE' },
          }),
        {
          name: 'get_source_profile',
          description:
            'Return the profile of the source that sent the current message, including the default region it usually reports about.',
          schema: z.object({}),
        },
      );
      const agent = new AmbiguityResolverAgent(
        appConfig,
        new ChatModelFactory(),
        { acquire: async () => 0 } as unknown as AiBudgetService,
        { toolsFor: () => [sourceProfile] } as unknown as AmbiguityAgentToolbox,
        { log: () => undefined } as unknown as LlmCallLogger,
      );
      const state = new ProcessingState({
        id: 'raw-1',
        text: 'Flooding in Millbrook, water over the road',
        sourceId: 'source-1',
      } as RawMessage);
      state.normalization.text = 'flooding in millbrook, water over the road';
      state.location.ambiguousHits = MILLBROOK_CANDIDATES as never;

      const decision = await agent.resolve(state);

      expect(decision).toMatchObject({
        status: 'selected',
        regionId: WESTHAVEN_MILLBROOK,
      });
      expect(decision.evidence?.length).toBeGreaterThan(0);
    }, 90_000);
  },
);
