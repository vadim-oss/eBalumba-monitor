import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ThreatType } from '../../../common/enums';
import { ThreatTypeConfig } from '../../../threat/entities/threat-type-config.entity';
import { assertThreatTypeTtlConfigs } from '../../../threat/threat-ttl';
import {
  SeedContext,
  SeedStep,
  SeedStepResult,
  seedStepResult,
} from '../seed-step';
import {
  ThreatTypeSeed,
  loadThreatTypeSeeds,
} from '../threat-type-seed.loader';

type ThreatTypeRow = Pick<
  ThreatTypeConfig,
  | 'id'
  | 'code'
  | 'parent'
  | 'displayName'
  | 'speechLabel'
  | 'icon'
  | 'mapColor'
  | 'defaultSound'
  | 'defaultTtlMinutes'
  | 'severity'
>;

const COMPARED_FIELDS: readonly (keyof ThreatTypeRow)[] = [
  'code',
  'parent',
  'displayName',
  'speechLabel',
  'icon',
  'mapColor',
  'defaultSound',
  'defaultTtlMinutes',
  'severity',
];

/**
 * Makes `threat_type_configs` equal to `threat-types.json`: missing types are
 * inserted, drifted rows rewritten, types outside the catalogue removed. Every
 * {@link ThreatType} must end up with a valid TTL, otherwise the run fails
 * before anything is written.
 */
@Injectable()
export class ThreatTypesStep implements SeedStep {
  readonly name = 'threat types';

  constructor(
    @InjectRepository(ThreatTypeConfig)
    private readonly typeConfigs: Repository<ThreatTypeConfig>,
  ) {}

  async run(context: SeedContext): Promise<SeedStepResult> {
    const rows = this.loadCatalog(context).map(toRow);
    assertThreatTypeTtlConfigs(rows);

    const wanted = new Set<ThreatType>(rows.map((row) => row.id));
    const existing = await this.typeConfigs.find();
    const byId = new Map(existing.map((row) => [row.id, row]));
    const stale = existing.filter((row) => !wanted.has(row.id));
    if (stale.length > 0) {
      await this.typeConfigs.remove(stale);
    }

    const result = seedStepResult({ deleted: stale.length });
    const changed: ThreatTypeConfig[] = [];
    for (const row of rows) {
      const current = byId.get(row.id);
      if (!current) {
        result.inserted += 1;
        changed.push(this.typeConfigs.create(row));
      } else if (sameRow(current, row)) {
        result.unchanged += 1;
      } else {
        result.updated += 1;
        changed.push(Object.assign(current, row));
      }
    }
    if (changed.length > 0) {
      await this.typeConfigs.save(changed);
    }
    return result;
  }

  /** The catalogue this step enforces, read from the seed directory. */
  protected loadCatalog(context: SeedContext): readonly ThreatTypeSeed[] {
    return loadThreatTypeSeeds(context.seedDir);
  }
}

function toRow(seed: ThreatTypeSeed): ThreatTypeRow {
  return {
    id: seed.type,
    code: seed.type,
    parent: seed.parent,
    displayName: seed.label,
    speechLabel: seed.speechLabel,
    icon: seed.icon,
    mapColor: seed.color,
    defaultSound: seed.defaultSound,
    defaultTtlMinutes: seed.ttlMinutes,
    severity: seed.severity,
  };
}

function sameRow(current: ThreatTypeConfig, next: ThreatTypeRow): boolean {
  return COMPARED_FIELDS.every((field) => current[field] === next[field]);
}
