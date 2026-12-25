import { Injectable } from '@nestjs/common';
import { AiBudgetService } from '../ai/budget/ai-budget.service';
import { AppConfig } from '../common/config/app-config.service';
import { OfficialAlertProviderRunner } from '../official-alert/providers/official-alert-provider.runner';
import { officialAlertWebhookEnabled } from '../official-alert/providers/official-alert-provider.factory';
import { RagCorpusRevisionService } from '../rag/rag-corpus-revision.service';
import { RagExperienceQueryRepository } from '../rag/rag-experience.query.repository';
import type { RuntimeInsightDto } from './dto/runtime-insight.dto';

/**
 * Which resolution paths this instance can take right now: LLM on or off
 * and its call budget, Local RAG auto-resolve and the size of its VERIFIED
 * corpus, and the official alert inputs. Lets a client (the demo scenario) explain up front
 * what a fresh deployment still needs. Never exposes secrets.
 */
@Injectable()
export class RuntimeInsightsService {
  constructor(
    private readonly appConfig: AppConfig,
    private readonly corpus: RagCorpusRevisionService,
    private readonly officialAlertProvider: OfficialAlertProviderRunner,
    private readonly experiences: RagExperienceQueryRepository,
    private readonly budget: AiBudgetService,
  ) {}

  async snapshot(): Promise<RuntimeInsightDto> {
    const [verifiedExperiences, corpusRevision] = await Promise.all([
      this.experiences.countVerified(),
      this.corpus.currentRevision(),
    ]);
    const { officialAlert, ai, rag } = this.appConfig;
    return {
      ai: {
        enabled: ai.enabled(),
        provider: ai.provider(),
        budget: this.budget.stats(),
      },
      rag: {
        autoResolveEnabled: rag.autoResolveEnabled(),
        retrievalMode: rag.retrievalMode(),
        verifiedExperiences,
        corpusRevision,
      },
      officialAlerts: {
        provider: this.officialAlertProvider.providerName,
        webhookEnabled: officialAlertWebhookEnabled(
          officialAlert.provider(),
          officialAlert.webhookSecret(),
        ),
      },
    };
  }
}
