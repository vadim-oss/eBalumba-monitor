import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { SeedOrigin } from '../../common/enums';
import { ThreatDetectionRule } from '../../threat/entities/threat-detection-rule.entity';
import { ThreatDetectionRuleRegistry } from '../../threat/detection/threat-detection-rule-registry.service';
import {
  loadThreatDetectionRuleSeeds,
  normalizeSeedExpression,
  ThreatDetectionRuleSeed,
} from '../../threat/detection/threat-detection-rule.loader';
import {
  threatDetectionRuleKey,
  validateThreatDetectionRule,
} from '../../threat/detection/threat-detection-rule.validation';

import { saveInBatches } from './seed-sync.util';

const WRITE_BATCH_SIZE = 200;

export class ThreatDetectionRuleSyncError extends Error {
  constructor(readonly code: string) {
    super(`threat_detection_seed_invalid:${code}`);
    this.name = 'ThreatDetectionRuleSyncError';
  }
}

/**
 * What to sync: `threat-detection-rules.json` of a seed directory, or rules
 * that are already loaded. Enabled rules absent from the seed are disabled
 * (an edited expression replaces the old rule instead of running beside it);
 * rows are never deleted.
 */
export type ThreatDetectionRuleSyncOptions =
  { seedDir: string } | { seeds: ThreatDetectionRuleSeed[] };

export interface ThreatDetectionRuleSyncStats {
  loaded: number;
  inserted: number;
  updated: number;
  unchanged: number;
  /** Enabled rules absent from the seed that this sync disabled. */
  disabled: number;
}

@Injectable()
export class ThreatDetectionRuleSyncService {
  constructor(
    private readonly registry: ThreatDetectionRuleRegistry,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async sync(
    options: ThreatDetectionRuleSyncOptions,
  ): Promise<ThreatDetectionRuleSyncStats> {
    const stats = await this.dataSource.transaction(async (manager) =>
      this.syncWith(manager.getRepository(ThreatDetectionRule), options),
    );
    await this.registry.reload();
    return stats;
  }

  private async syncWith(
    rules: Repository<ThreatDetectionRule>,
    options: ThreatDetectionRuleSyncOptions,
  ): Promise<ThreatDetectionRuleSyncStats> {
    const desired = new Map<string, ThreatDetectionRuleSeed>();
    ingest(
      'seeds' in options
        ? options.seeds
        : loadThreatDetectionRuleSeeds(options.seedDir),
      desired,
    );
    const existing = await rules.find();
    const upserts = planUpserts(rules, desired, existing);
    const absentFromSeed = existing.filter(
      (row) => !desired.has(ruleKeyOf(row)),
    );
    const toDisable = absentFromSeed.filter((row) => row.enabled);
    for (const row of toDisable) {
      row.enabled = false;
    }

    await saveInBatches(
      rules,
      [...upserts.toInsert, ...upserts.toUpdate, ...toDisable],
      WRITE_BATCH_SIZE,
    );

    return {
      loaded: desired.size,
      inserted: upserts.toInsert.length,
      updated: upserts.toUpdate.length,
      unchanged: upserts.unchanged + absentFromSeed.length - toDisable.length,
      disabled: toDisable.length,
    };
  }
}

function ruleKeyOf(row: ThreatDetectionRule): string {
  return threatDetectionRuleKey(
    row.matchType,
    row.normalizedExpression ?? row.expression,
  );
}

function planUpserts(
  rules: Repository<ThreatDetectionRule>,
  desired: Map<string, ThreatDetectionRuleSeed>,
  existing: ThreatDetectionRule[],
): {
  toInsert: ThreatDetectionRule[];
  toUpdate: ThreatDetectionRule[];
  unchanged: number;
} {
  const existingByKey = new Map(existing.map((row) => [ruleKeyOf(row), row]));
  const toInsert: ThreatDetectionRule[] = [];
  const toUpdate: ThreatDetectionRule[] = [];
  let unchanged = 0;
  for (const [key, next] of desired) {
    const current = existingByKey.get(key);
    if (!current) {
      toInsert.push(
        rules.create({ ...seedRuleFields(next), matchType: next.matchType }),
      );
    } else if (sameRule(current, next)) {
      unchanged += 1;
    } else {
      Object.assign(current, seedRuleFields(next));
      toUpdate.push(current);
    }
  }
  return { toInsert, toUpdate, unchanged };
}

/** Entity fields a seed rule owns, with seed defaults applied. */
function seedRuleFields(next: ThreatDetectionRuleSeed) {
  return {
    expression: next.expression,
    normalizedExpression: next.normalizedExpression ?? null,
    kind: next.kind,
    threatType: next.threatType ?? null,
    action: next.action,
    infoHorizon: next.infoHorizon ?? null,
    scopeHint: next.scopeHint ?? null,
    mentionedModels: next.mentionedModels ?? [],
    priority: next.priority,
    specificity: next.specificity,
    enabled: next.enabled !== false,
    source: next.source,
  };
}

const COMPARED_RULE_FIELDS = [
  'expression',
  'kind',
  'threatType',
  'action',
  'infoHorizon',
  'scopeHint',
  'priority',
  'specificity',
  'enabled',
  'source',
] as const;

function ingest(
  seeds: ThreatDetectionRuleSeed[],
  desired: Map<string, ThreatDetectionRuleSeed>,
): void {
  for (const seed of seeds) {
    const normalizedExpression = normalizeSeedExpression(seed);
    const next: ThreatDetectionRuleSeed = {
      ...seed,
      source: SeedOrigin.SEED,
      normalizedExpression,
      enabled: seed.enabled !== false,
    };
    const code = validateThreatDetectionRule(next);
    if (code) {
      throw new ThreatDetectionRuleSyncError(code);
    }
    desired.set(
      threatDetectionRuleKey(next.matchType, normalizedExpression),
      next,
    );
  }
}

function sameRule(
  current: ThreatDetectionRule,
  next: ThreatDetectionRuleSeed,
): boolean {
  const fields = seedRuleFields(next);
  return (
    COMPARED_RULE_FIELDS.every((field) => current[field] === fields[field]) &&
    (current.normalizedExpression ?? '') ===
      (fields.normalizedExpression ?? '') &&
    mentionedModelsEqual(current.mentionedModels, next.mentionedModels)
  );
}

function mentionedModelsEqual(
  current: string[] | null | undefined,
  next: string[] | null | undefined,
): boolean {
  const left = [...(current ?? [])].sort();
  const right = [...(next ?? [])].sort();
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}
