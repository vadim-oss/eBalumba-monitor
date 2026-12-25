import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  DeepPartial,
  EntityManager,
  FindOptionsWhere,
  Repository,
} from 'typeorm';
import { UserThreatPreference } from './entities/user-threat-preference.entity';
import { UserOfficialAlertLevelPreference } from './entities/user-official-alert-level-preference.entity';
import { UserSignalKindPreference } from './entities/user-signal-kind-preference.entity';
import { OfficialAlertLevel, SignalKind, ThreatType } from '../common/enums';
import { Installation } from '../installation/entities/installation.entity';
import {
  defaultOfficialAlertLevelPreferences,
  defaultSignalKindPreferences,
  defaultThreatTypePreference,
} from './preference-defaults';

export interface PreferencesPayload {
  installationId: string;
  officialAlertLevels: Array<{
    alertLevel: OfficialAlertLevel;
    soundEnabled: boolean;
    textToSpeech: boolean;
  }>;
  threatTypes: Array<{
    threatType: ThreatType;
    displayEnabled: boolean;
    soundEnabled: boolean;
    textToSpeech: boolean;
  }>;
  signalKinds: Array<{
    signalKind: SignalKind;
    displayEnabled: boolean;
    textToSpeech: boolean;
  }>;
}

/**
 * Reads and replaces the notification preferences of an installation. A read
 * lists every hazard type, official alert level and signal kind; entries
 * without a stored row come back with their defaults and nothing is written.
 */
@Injectable()
export class PreferencesService {
  constructor(
    @InjectRepository(UserThreatPreference)
    private readonly threatPreferences: Repository<UserThreatPreference>,
    @InjectRepository(UserOfficialAlertLevelPreference)
    private readonly officialPreferences: Repository<UserOfficialAlertLevelPreference>,
    @InjectRepository(UserSignalKindPreference)
    private readonly signalKindPreferences: Repository<UserSignalKindPreference>,
    private readonly dataSource: DataSource,
  ) {}

  async get(installationId: string): Promise<PreferencesPayload> {
    const exists = await this.dataSource
      .getRepository(Installation)
      .existsBy({ id: installationId });
    if (!exists) {
      throw new NotFoundException(`Installation ${installationId} not found`);
    }
    return this.read(installationId);
  }

  /**
   * Replaces each given group in one transaction; a group left out is not
   * touched (its stored rows stay as they are). The installation row is
   * locked for the duration, so concurrent replaces of one installation never
   * collide on the unique keys of their delete-then-insert.
   */
  async replace(
    installationId: string,
    input: {
      officialAlertLevels?: PreferencesPayload['officialAlertLevels'];
      threatTypes?: PreferencesPayload['threatTypes'];
      signalKinds?: PreferencesPayload['signalKinds'];
    },
  ): Promise<PreferencesPayload> {
    await this.dataSource.transaction(async (manager) => {
      const installation = await manager.getRepository(Installation).findOne({
        select: { id: true },
        where: { id: installationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!installation) {
        throw new NotFoundException(`Installation ${installationId} not found`);
      }
      if (input.threatTypes) {
        await replaceGroup(
          manager.getRepository(UserThreatPreference),
          installationId,
          input.threatTypes,
        );
      }
      if (input.officialAlertLevels) {
        await replaceGroup(
          manager.getRepository(UserOfficialAlertLevelPreference),
          installationId,
          input.officialAlertLevels,
        );
      }
      if (input.signalKinds) {
        await replaceGroup(
          manager.getRepository(UserSignalKindPreference),
          installationId,
          input.signalKinds,
        );
      }
    });

    return this.read(installationId);
  }

  /**
   * Writes the default preference of every hazard type, official alert level
   * and signal kind for a new installation, through the caller's transaction.
   */
  async seedDefaults(
    manager: EntityManager,
    installationId: string,
  ): Promise<void> {
    const threats = manager.getRepository(UserThreatPreference);
    const official = manager.getRepository(UserOfficialAlertLevelPreference);
    const signals = manager.getRepository(UserSignalKindPreference);
    await threats.save(
      Object.values(ThreatType).map((threatType) =>
        threats.create({
          installationId,
          ...defaultThreatTypePreference(threatType),
        }),
      ),
    );
    await official.save(
      defaultOfficialAlertLevelPreferences().map((item) =>
        official.create({ installationId, ...item }),
      ),
    );
    await signals.save(
      defaultSignalKindPreferences().map((item) =>
        signals.create({ installationId, ...item }),
      ),
    );
  }

  private async read(installationId: string): Promise<PreferencesPayload> {
    const [threatRows, officialRows, signalRows] = await Promise.all([
      this.threatPreferences.find({ where: { installationId } }),
      this.officialPreferences.find({ where: { installationId } }),
      this.signalKindPreferences.find({ where: { installationId } }),
    ]);
    return {
      installationId,
      officialAlertLevels: this.mergeOfficial(officialRows),
      threatTypes: this.mergeThreats(threatRows),
      signalKinds: this.mergeSignalKinds(signalRows),
    };
  }

  private mergeThreats(
    rows: UserThreatPreference[],
  ): PreferencesPayload['threatTypes'] {
    const byType = new Map(rows.map((row) => [row.threatType, row]));
    return Object.values(ThreatType).map((threatType) => {
      const existing = byType.get(threatType);
      const defaults = defaultThreatTypePreference(threatType);
      return existing
        ? {
            threatType,
            displayEnabled: existing.displayEnabled,
            soundEnabled: existing.soundEnabled,
            textToSpeech: existing.textToSpeech,
          }
        : defaults;
    });
  }

  private mergeOfficial(
    rows: UserOfficialAlertLevelPreference[],
  ): PreferencesPayload['officialAlertLevels'] {
    const byLevel = new Map(rows.map((row) => [row.alertLevel, row]));
    return defaultOfficialAlertLevelPreferences().map((defaults) => {
      const existing = byLevel.get(defaults.alertLevel);
      return existing
        ? {
            alertLevel: existing.alertLevel,
            soundEnabled: existing.soundEnabled,
            textToSpeech: existing.textToSpeech,
          }
        : defaults;
    });
  }

  private mergeSignalKinds(
    rows: UserSignalKindPreference[],
  ): PreferencesPayload['signalKinds'] {
    const byKind = new Map(rows.map((row) => [row.signalKind, row]));
    return defaultSignalKindPreferences().map((defaults) => {
      const existing = byKind.get(defaults.signalKind);
      return existing
        ? {
            signalKind: existing.signalKind,
            displayEnabled: existing.displayEnabled,
            textToSpeech: existing.textToSpeech,
          }
        : defaults;
    });
  }
}

/** Deletes the installation's rows of one group and inserts the given items. */
async function replaceGroup<Row extends { installationId: string }>(
  repository: Repository<Row>,
  installationId: string,
  items: ReadonlyArray<Partial<Row>>,
): Promise<void> {
  await repository.delete({ installationId } as FindOptionsWhere<Row>);
  await repository.save(
    items.map((item) =>
      repository.create({ ...item, installationId } as DeepPartial<Row>),
    ),
  );
}
