import type {
  AiBudgetService,
  AiBudgetStats,
} from '../ai/budget/ai-budget.service';
import type { AppConfig } from '../common/config/app-config.service';
import type { OfficialAlertProviderKind } from '../common/config/official-alert-provider-kind';
import type { OfficialAlertProviderRunner } from '../official-alert/providers/official-alert-provider.runner';
import type { RagCorpusRevisionService } from '../rag/rag-corpus-revision.service';
import type { RagExperienceQueryRepository } from '../rag/rag-experience.query.repository';
import { RuntimeInsightsService } from './runtime-insights.service';

const BUDGET: AiBudgetStats = {
  windowStartedAt: '2026-10-08T12:00:00.000Z',
  liveCallsThisMinute: 2,
  bulkCallsThisMinute: 1,
  waitingCalls: 0,
  fallbackCallsThisMinute: 0,
  fallbackCallsToday: 1,
  limits: {
    liveCallsPerMinute: 30,
    bulkCallsPerMinute: 10,
    callsPerSourcePerMinute: 6,
    callsPerOfficialSourcePerMinute: 12,
    fallbackCallsPerMinute: 5,
    fallbackCallsPerDay: 200,
  },
};

function service(kind: OfficialAlertProviderKind, webhookSecret: string) {
  const appConfig = {
    ai: { enabled: () => false, provider: () => 'gemini' },
    rag: { autoResolveEnabled: () => true, retrievalMode: () => 'vector' },
    officialAlert: { provider: () => kind, webhookSecret: () => webhookSecret },
  } as unknown as AppConfig;
  const experiences = { countVerified: jest.fn().mockResolvedValue(109) };
  const runtime = new RuntimeInsightsService(
    appConfig,
    {
      currentRevision: () => Promise.resolve(2),
    } as unknown as RagCorpusRevisionService,
    { providerName: 'demo+webhook' } as unknown as OfficialAlertProviderRunner,
    experiences as unknown as RagExperienceQueryRepository,
    { stats: () => BUDGET } as unknown as AiBudgetService,
  );
  return { runtime, experiences };
}

describe('RuntimeInsightsService', () => {
  it('reports the resolution paths, the LLM budget, the VERIFIED corpus size and the webhook switch', async () => {
    const { runtime, experiences } = service('demo', 'secret-value');

    await expect(runtime.snapshot()).resolves.toEqual({
      ai: { enabled: false, provider: 'gemini', budget: BUDGET },
      rag: {
        autoResolveEnabled: true,
        retrievalMode: 'vector',
        verifiedExperiences: 109,
        corpusRevision: 2,
      },
      officialAlerts: { provider: 'demo+webhook', webhookEnabled: true },
    });
    expect(experiences.countVerified).toHaveBeenCalled();
  });

  it('reports the webhook closed for the demo timeline without a secret and never leaks the secret', async () => {
    const closed = await service('demo', '').runtime.snapshot();
    const open = await service('webhook', 'secret-value').runtime.snapshot();

    expect(closed.officialAlerts.webhookEnabled).toBe(false);
    expect(open.officialAlerts.webhookEnabled).toBe(true);
    expect(JSON.stringify(open)).not.toContain('secret-value');
  });
});
