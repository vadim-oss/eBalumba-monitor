import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { SeedOrigin } from '../../common/enums';
import { Source } from '../../source/entities/source.entity';
import { MessageStructureContract } from '../../processing/entities/message-structure-contract.entity';
import { SourceMessageStructureContract } from '../../processing/entities/source-message-structure-contract.entity';
import {
  loadMessageStructureContractSeeds,
  loadSourceMessageStructureContractSeeds,
  MessageStructureContractSeedError,
  normalizeSourceExternalId,
  type MessageStructureContractSeed,
  type SourceMessageStructureContractSeed,
} from './message-structure-contract.loader';

type DefinitionOutcome = 'inserted' | 'updated' | 'unchanged';

export interface MessageStructureContractSyncOptions {
  /** Seed directory to read the contract and binding files from. */
  seedDir: string;
}

export interface MessageStructureContractSyncStats {
  definitions: number;
  bindings: number;
  /** Definitions written for the first time. */
  inserted: number;
  /** Definitions rewritten, or whose source bindings changed. */
  updated: number;
  unchanged: number;
  bindingsInserted: number;
  bindingsUpdated: number;
  bindingsDisabled: number;
  definitionsDisabled: number;
  skippedMissingSource: number;
}

@Injectable()
export class MessageStructureContractSyncService {
  private readonly logger = new Logger(
    MessageStructureContractSyncService.name,
  );

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async sync(
    options: MessageStructureContractSyncOptions,
  ): Promise<MessageStructureContractSyncStats> {
    const definitions = loadMessageStructureContractSeeds(options.seedDir);
    const bindings = loadSourceMessageStructureContractSeeds(options.seedDir);
    return this.dataSource.transaction((manager) =>
      this.syncWithManager(manager, { definitions, bindings }),
    );
  }

  async syncWithManager(
    manager: EntityManager,
    loaded: {
      definitions: MessageStructureContractSeed[];
      bindings: SourceMessageStructureContractSeed[];
    },
  ): Promise<MessageStructureContractSyncStats> {
    const contracts = manager.getRepository(MessageStructureContract);
    const bindings = manager.getRepository(SourceMessageStructureContract);
    const sources = manager.getRepository(Source);
    const stats = emptyStats(loaded);
    const byKey = new Map<string, MessageStructureContract>();
    const outcomes = new Map<string, DefinitionOutcome>();
    for (const seed of loaded.definitions) {
      const { row, outcome } = await this.upsertDefinition(contracts, seed);
      byKey.set(`${seed.code}@${seed.version}`, row);
      outcomes.set(row.id, outcome);
    }
    const desiredBindings = new Set<string>();
    for (const seed of loaded.bindings) {
      const definition = byKey.get(
        `${seed.contractCode}@${seed.contractVersion}`,
      );
      if (!definition) {
        throw new MessageStructureContractSeedError(
          'binding_unknown_contract',
          `binding ${seed.contractCode}@${seed.contractVersion} has no definition`,
        );
      }
      const source = await this.findSource(sources, seed, stats);
      if (!source) {
        continue;
      }
      desiredBindings.add(`${source.id}:${definition.id}`);
      const changed = await this.upsertBinding(
        bindings,
        source.id,
        definition.id,
        seed,
        stats,
      );
      if (changed && outcomes.get(definition.id) === 'unchanged') {
        outcomes.set(definition.id, 'updated');
      }
    }
    for (const outcome of outcomes.values()) {
      stats[outcome] += 1;
    }
    await this.disableStaleBindings(bindings, desiredBindings, stats);
    await this.disableOrphanDefinitions(
      contracts,
      bindings,
      loaded.definitions,
      stats,
    );
    return stats;
  }

  /** Finds the bound source; a missing one is skipped with a warning. */
  private async findSource(
    sources: Repository<Source>,
    seed: SourceMessageStructureContractSeed,
    stats: MessageStructureContractSyncStats,
  ): Promise<Source | null> {
    const rows = await sources.find({ where: { type: seed.sourceType } });
    const source =
      rows.find(
        (item) =>
          typeof item.externalId === 'string' &&
          normalizeSourceExternalId(seed.sourceType, item.externalId) ===
            seed.sourceExternalId,
      ) ?? null;
    if (source) {
      return source;
    }
    stats.skippedMissingSource += 1;
    this.logger.warn(
      JSON.stringify({
        event: 'structure_contract_source_not_found',
        sourceType: seed.sourceType,
        sourceExternalId: seed.sourceExternalId,
      }),
    );
    return null;
  }

  private async upsertDefinition(
    contracts: Repository<MessageStructureContract>,
    seed: MessageStructureContractSeed,
  ): Promise<{ row: MessageStructureContract; outcome: DefinitionOutcome }> {
    const existing = await contracts.findOne({
      where: { code: seed.code, version: seed.version },
    });
    if (!existing) {
      const row = await contracts.save(
        contracts.create({ ...seed, origin: SeedOrigin.SEED }),
      );
      return { row, outcome: 'inserted' };
    }
    if (
      existing.definitionHash &&
      existing.definitionHash !== seed.definitionHash
    ) {
      throw new MessageStructureContractSeedError(
        'immutable_version_changed',
        `${seed.code}@${seed.version} definitionHash changed; create V2 instead of rewriting V1`,
      );
    }
    const same =
      existing.definitionHash === seed.definitionHash &&
      existing.enabled === seed.enabled &&
      existing.priority === seed.priority &&
      existing.description === seed.description &&
      existing.parserKey === seed.parserKey &&
      existing.parserVersion === seed.parserVersion &&
      existing.outputSchemaVersion === seed.outputSchemaVersion &&
      existing.configHash === seed.configHash;
    if (same) {
      return { row: existing, outcome: 'unchanged' };
    }
    const row = await contracts.save({
      ...existing,
      ...seed,
      origin: SeedOrigin.SEED,
    });
    return { row, outcome: 'updated' };
  }

  private async upsertBinding(
    bindings: Repository<SourceMessageStructureContract>,
    sourceId: string,
    contractId: string,
    seed: SourceMessageStructureContractSeed,
    stats: MessageStructureContractSyncStats,
  ): Promise<boolean> {
    const existing = await bindings.findOne({
      where: { sourceId, contractId },
    });
    const priorityOverride = seed.priorityOverride ?? null;
    if (
      existing &&
      existing.enabled === seed.enabled &&
      existing.priorityOverride === priorityOverride &&
      existing.origin === SeedOrigin.SEED
    ) {
      return false;
    }
    if (!existing) {
      await bindings.save(
        bindings.create({
          sourceId,
          contractId,
          enabled: seed.enabled,
          priorityOverride,
          origin: SeedOrigin.SEED,
        }),
      );
      stats.bindingsInserted += 1;
      return true;
    }
    existing.enabled = seed.enabled;
    existing.priorityOverride = priorityOverride;
    existing.origin = SeedOrigin.SEED;
    await bindings.save(existing);
    stats.bindingsUpdated += 1;
    return true;
  }

  private async disableStaleBindings(
    bindings: Repository<SourceMessageStructureContract>,
    desired: Set<string>,
    stats: MessageStructureContractSyncStats,
  ): Promise<void> {
    const rows = await bindings.find({ where: { origin: SeedOrigin.SEED } });
    for (const row of rows) {
      if (desired.has(`${row.sourceId}:${row.contractId}`) || !row.enabled) {
        continue;
      }
      row.enabled = false;
      await bindings.save(row);
      stats.bindingsDisabled += 1;
    }
  }

  private async disableOrphanDefinitions(
    contracts: Repository<MessageStructureContract>,
    bindings: Repository<SourceMessageStructureContract>,
    seeds: MessageStructureContractSeed[],
    stats: MessageStructureContractSyncStats,
  ): Promise<void> {
    const catalog = new Set(
      seeds.map((seed) => `${seed.code}@${seed.version}`),
    );
    const rows = await contracts.find({ where: { origin: SeedOrigin.SEED } });
    for (const row of rows) {
      if (catalog.has(`${row.code}@${row.version}`) || !row.enabled) {
        continue;
      }
      const active = await bindings.count({
        where: { contractId: row.id, enabled: true },
      });
      if (active > 0) {
        continue;
      }
      row.enabled = false;
      await contracts.save(row);
      stats.definitionsDisabled += 1;
    }
  }
}

function emptyStats(loaded: {
  definitions: MessageStructureContractSeed[];
  bindings: SourceMessageStructureContractSeed[];
}): MessageStructureContractSyncStats {
  return {
    definitions: loaded.definitions.length,
    bindings: loaded.bindings.length,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    bindingsInserted: 0,
    bindingsUpdated: 0,
    bindingsDisabled: 0,
    definitionsDisabled: 0,
    skippedMissingSource: 0,
  };
}
