import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { LocationAlias } from './entities/location-alias.entity';
import { Region } from './entities/region.entity';
import {
  buildLocationAliasIndex,
  LocationAliasIndexSnapshot,
} from './location-alias-index';

export interface LocationAliasIndexStats {
  /** Indexed phrases (aliases and region names) across all first tokens. */
  phrases: number;
  regions: number;
}

/**
 * Lazily built, cached alias index. Seeding invalidates it; the application
 * bootstrap rebuilds it right after seeding so the first message does not
 * pay for the build.
 */
@Injectable()
export class LocationAliasIndexService {
  private snapshot: LocationAliasIndexSnapshot | null = null;

  constructor(
    @InjectRepository(LocationAlias)
    private readonly aliases: Repository<LocationAlias>,
    @InjectRepository(Region)
    private readonly regions: Repository<Region>,
  ) {}

  invalidate(): void {
    this.snapshot = null;
  }

  /** Drops the cached snapshot and builds a fresh one from the tables. */
  async rebuild(): Promise<LocationAliasIndexStats> {
    this.invalidate();
    const snapshot = await this.getSnapshot();
    let phrases = 0;
    for (const entries of snapshot.byFirstToken.values()) {
      phrases += entries.length;
    }
    return { phrases, regions: snapshot.regionsById.size };
  }

  async getSnapshot(): Promise<LocationAliasIndexSnapshot> {
    if (this.snapshot) {
      return this.snapshot;
    }
    const [aliases, regions] = await Promise.all([
      this.aliases.find(),
      this.regions.find(),
    ]);
    this.snapshot = buildLocationAliasIndex(aliases, regions);
    return this.snapshot;
  }
}
