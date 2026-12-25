import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Region } from '../../geo/entities/region.entity';
import { Source } from '../../source/entities/source.entity';
import {
  isOfficialSourceSeed,
  loadSourceSeeds,
  SourceSeed,
} from './source-seed.loader';
import { SeedValidationError } from './seed-validation.error';

export interface SourceSeedStats {
  seeds: number;
  inserted: number;
}

@Injectable()
export class SourceSeedService {
  constructor(
    @InjectRepository(Source)
    private readonly sources: Repository<Source>,
    @InjectRepository(Region)
    private readonly regions: Repository<Region>,
  ) {}

  /**
   * Inserts the sources of `sources.json` that are not in the table yet
   * (matched by type and external id). Rows already there keep their
   * operator-tuned values (trust, enabled flag, default region).
   */
  async seed(seedDir: string): Promise<SourceSeedStats> {
    const seeds = loadSourceSeeds(seedDir);
    const existing = new Set(
      (
        await this.sources.find({ select: { type: true, externalId: true } })
      ).map((source) => sourceKey(source.type, source.externalId)),
    );
    let inserted = 0;
    for (const seed of seeds) {
      if (existing.has(sourceKey(seed.type, seed.externalId))) {
        continue;
      }
      await this.sources.save(
        this.sources.create({
          name: seed.name,
          type: seed.type,
          externalId: seed.externalId,
          enabled: seed.enabled,
          trustWeight: seed.trustWeight,
          isOfficial: isOfficialSourceSeed(seed),
          signatures: seed.signatures,
          defaultRegionId: await this.resolveDefaultRegionId(seed),
        }),
      );
      inserted += 1;
    }
    return { seeds: seeds.length, inserted };
  }

  private async resolveDefaultRegionId(
    seed: SourceSeed,
  ): Promise<string | null> {
    if (!seed.defaultRegionCode) {
      return null;
    }
    const region = await this.regions.findOne({
      where: { code: seed.defaultRegionCode },
    });
    if (!region) {
      throw new SeedValidationError(
        `source ${seed.externalId} has unknown default region ${seed.defaultRegionCode}`,
      );
    }
    return region.id;
  }
}

function sourceKey(type: string, externalId: string | null): string {
  return `${type}\0${externalId ?? ''}`;
}
