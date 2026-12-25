import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LocationAlias } from '../geo/entities/location-alias.entity';
import { Region } from '../geo/entities/region.entity';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { ChatModelFactory } from './providers/chat-model.factory';
import { AiModelFactory } from './factories/ai-model.factory';
import { AmbiguityResolverAgent } from './agents/ambiguity-resolver.agent';
import { ClaimLinker } from './agents/claim-linker';
import { SearchLocationAliasesTool } from './tools/search-location-aliases.tool';
import { FindSettlementTool } from './tools/find-settlement.tool';
import { GetRegionHierarchyTool } from './tools/get-region-hierarchy.tool';
import { GetRecentSourceMessagesTool } from './tools/get-recent-source-messages.tool';
import { GetSourceProfileTool } from './tools/get-source-profile.tool';
import { GetActiveEventsTool } from './tools/get-active-events.tool';
import { AmbiguityAgentToolbox } from './tools/ambiguity-agent.toolbox';
import { AiCacheService } from './cache/ai-cache.service';
import { AiBudgetService } from './budget/ai-budget.service';
import { AiInvocationService } from './invocation/ai-invocation.service';
import { LlmCallLogger } from './logging/llm-call.logger';
import { LlmBatchCoordinator } from './batch/llm-batch.coordinator';
import { SourceModule } from '../source/source.module';
import { ThreatModule } from '../threat/threat.module';

/**
 * LLM access for the understanding pipeline: chat model providers and
 * fallback, structured invocation with cache and budgets, the batch
 * coordinator, prompts, the claim linker (one structured LLM call), and the tool-calling
 * ambiguity agent with its six read-only tools. Embeddings live in
 * `EmbeddingModule`; this module neither stores nor retrieves RAG experience.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([LocationAlias, Region, RawMessage]),
    SourceModule,
    ThreatModule,
  ],
  providers: [
    ChatModelFactory,
    AiModelFactory,
    SearchLocationAliasesTool,
    FindSettlementTool,
    GetRegionHierarchyTool,
    GetRecentSourceMessagesTool,
    GetSourceProfileTool,
    GetActiveEventsTool,
    AmbiguityAgentToolbox,
    AmbiguityResolverAgent,
    ClaimLinker,
    AiCacheService,
    AiBudgetService,
    AiInvocationService,
    LlmBatchCoordinator,
    LlmCallLogger,
  ],
  exports: [
    AmbiguityResolverAgent,
    ClaimLinker,
    AiModelFactory,
    AiBudgetService,
    AiInvocationService,
    LlmBatchCoordinator,
  ],
})
export class AiModule {}
