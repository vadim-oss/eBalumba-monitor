import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { Installation } from './entities/installation.entity';
import { LocationMode, Platform, RegionType } from '../common/enums';
import { Region } from '../geo/entities/region.entity';
import { PreferencesService } from '../preferences/preferences.service';

interface RegionReferences {
  homeCommunityId?: string | null;
  currentCommunityId?: string | null;
  stateId?: string | null;
}

@Injectable()
export class InstallationService {
  constructor(
    @InjectRepository(Installation)
    private readonly installations: Repository<Installation>,
    @InjectRepository(Region)
    private readonly regions: Repository<Region>,
    private readonly preferences: PreferencesService,
    private readonly dataSource: DataSource,
  ) {}

  /** Registers the installation and its default preferences in one transaction. */
  async create(input: {
    platform?: Platform;
    homeCommunityId?: string | null;
    currentCommunityId?: string | null;
    stateId?: string;
    locationMode?: LocationMode;
  }): Promise<Installation> {
    await this.assertRegions(input);
    const homeCommunityId = input.homeCommunityId ?? null;
    return this.dataSource.transaction(async (manager) => {
      const installations = manager.getRepository(Installation);
      const saved = await installations.save(
        installations.create({
          platform: input.platform ?? Platform.ANDROID,
          homeCommunityId,
          currentCommunityId: input.currentCommunityId ?? homeCommunityId,
          stateId: input.stateId ?? null,
          locationMode: input.locationMode ?? LocationMode.MANUAL,
        }),
      );
      await this.preferences.seedDefaults(manager, saved.id);
      return saved;
    });
  }

  async updateLocation(
    id: string,
    input: {
      homeCommunityId?: string | null;
      currentCommunityId?: string | null;
      stateId?: string | null;
      locationMode?: LocationMode;
    },
  ): Promise<Installation> {
    const installation = await this.require(id);
    await this.assertRegions(input);
    if (input.homeCommunityId !== undefined) {
      installation.homeCommunityId = input.homeCommunityId;
    }
    if (input.currentCommunityId !== undefined) {
      installation.currentCommunityId = input.currentCommunityId;
    }
    if (input.stateId !== undefined) {
      installation.stateId = input.stateId;
    }
    if (input.locationMode !== undefined) {
      installation.locationMode = input.locationMode;
    }
    installation.lastSeenAt = new Date();
    return this.installations.save(installation);
  }

  findById(id: string): Promise<Installation | null> {
    return this.installations.findOne({ where: { id } });
  }

  /**
   * The referenced regions must exist and be of the right level, so a stale
   * or mistyped id is a 400 instead of a foreign key violation.
   */
  private async assertRegions(input: RegionReferences): Promise<void> {
    const expected = new Map<string, RegionType>();
    for (const id of [input.homeCommunityId, input.currentCommunityId]) {
      if (id) {
        expected.set(id, RegionType.COMMUNITY);
      }
    }
    if (input.stateId) {
      expected.set(input.stateId, RegionType.STATE);
    }
    if (expected.size === 0) {
      return;
    }
    const found = await this.regions.find({
      select: { id: true, type: true },
      where: { id: In([...expected.keys()]) },
    });
    const typeOf = new Map(found.map((region) => [region.id, region.type]));
    const invalid = [...expected].filter(
      ([id, type]) => typeOf.get(id) !== type,
    );
    if (invalid.length > 0) {
      throw new BadRequestException(
        invalid.map(([id, type]) => `${id} is not a ${type} region`),
      );
    }
  }

  private async require(id: string): Promise<Installation> {
    const installation = await this.findById(id);
    if (!installation) {
      throw new NotFoundException(`Installation ${id} not found`);
    }
    return installation;
  }
}
