import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { OfficialAlertType, RegionType } from '../common/enums';
import { Region } from '../geo/entities/region.entity';
import {
  OFFICIAL_ALERT_COLORS,
  OFFICIAL_ALERT_LABELS,
  officialAlertTypePriorityRank,
} from './official-alert.colors';
import { OfficialAlertRepository } from './official-alert.repository';
import type { PersistedOfficialAlertChange } from './official-alert.repository';
import {
  aggregateActiveAlerts,
  applyOfficialAlertChange,
  normalizeStoredActiveAlerts,
} from './official-active-alerts';
import {
  OfficialAlertChange,
  OfficialAlertState,
  type OfficialAlertTypeWatermarks,
  OfficialRegionAlert,
} from './official-region-alert.interface';
import {
  OfficialAlertClosingTargets,
  OfficialAlertCoverageIndex,
} from './official-alert-coverage';
import { OfficialAlertLevelNormalizer } from './official-alert-level';
import { toPublicOfficialAlert } from './official-alert-public';
import { buildOfficialAlertCurrentTree } from './official-alert-current-tree';
import {
  OfficialAlertPublisher,
  OfficialAlertTypeLifecycleListener,
} from './official-alert.publisher';

export type { OfficialRegionAlert };

export interface OfficialAlertUpsertResult {
  /** Regions whose stored state changed (new version, SSE event published). */
  changedRegionCodes: string[];
  /**
   * Region codes no seeded state, district or community answers to; their
   * changes were ignored.
   */
  skippedRegionCodes: string[];
}

/**
 * System of record for official alerts. Providers (demo timeline, webhook)
 * report per-type changes through `upsert`; the service folds them into the
 * per-region state held in memory, persists changed regions through
 * `OfficialAlertRepository` and hands them to `OfficialAlertPublisher` (SSE
 * plus the all-clear listeners).
 */
@Injectable()
export class OfficialAlertService {
  private readonly logger = new Logger(OfficialAlertService.name);
  private readonly memory = new Map<string, OfficialRegionAlert>();
  private coverageIndex = OfficialAlertCoverageIndex.empty();
  private coverageLoaded = false;
  private readonly unknownRegionCodesLogged = new Set<string>();
  private readonly levels = new OfficialAlertLevelNormalizer();
  /** Serializes upserts: each one reads and rewrites the in-memory state. */
  private upsertQueue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly repository: OfficialAlertRepository,
    private readonly publisher: OfficialAlertPublisher,
    @InjectRepository(Region)
    private readonly regions: Repository<Region>,
  ) {}

  /**
   * Loads the coverage index and the persisted per-region state. Called by
   * the application bootstrap after seeding and before the provider starts;
   * returns how many region states were restored.
   */
  async restoreState(): Promise<number> {
    await this.ensureCoverageIndex();
    await this.loadFromDatabase();
    return this.memory.size;
  }

  getCurrent(): OfficialRegionAlert[] {
    return [...this.memory.values()].sort((left, right) =>
      left.regionName.localeCompare(right.regionName, 'en'),
    );
  }

  /** The current alerts nested by region; loads the coverage index first. */
  async getCurrentTree() {
    await this.ensureCoverageIndex();
    return buildOfficialAlertCurrentTree(this.getCurrent(), this.coverageIndex);
  }

  async getCurrentPublic() {
    await this.ensureCoverageIndex();
    return this.getCurrent().map((alert) =>
      toPublicOfficialAlert(
        alert,
        this.coverageIndex.coverageFor(alert.regionCode),
      ),
    );
  }

  /** Reloads the region catalogue the coverage index is built from. */
  async refreshCoverageIndex(): Promise<void> {
    this.coverageLoaded = false;
    await this.ensureCoverageIndex();
    for (const [code, alert] of this.memory) {
      this.memory.set(code, this.decorate(alert, alert.version));
    }
  }

  catalog() {
    return Object.values(OfficialAlertType).map((type) => ({
      type,
      color: OFFICIAL_ALERT_COLORS[type],
      label: OFFICIAL_ALERT_LABELS[type],
      /** 0 = highest priority (same order as map primary-type selection). */
      priority: officialAlertTypePriorityRank(type),
    }));
  }

  registerTypeLifecycleListener(
    listener: OfficialAlertTypeLifecycleListener,
  ): void {
    this.publisher.registerTypeLifecycleListener(listener);
  }

  async closingTargets(
    officialRegionCode: string,
  ): Promise<OfficialAlertClosingTargets> {
    await this.ensureCoverageIndex();
    return this.coverageIndex.closingTargetsFor(officialRegionCode);
  }

  async compatibleActiveClosingTargets(
    officialAlertType: OfficialAlertType,
  ): Promise<OfficialAlertClosingTargets> {
    await this.ensureCoverageIndex();
    const stateIds = new Set<string>();
    const communityIds = new Set<string>();
    for (const alert of this.memory.values()) {
      if (!alert.activeAlerts.some((item) => item.type === officialAlertType)) {
        continue;
      }
      const targets = this.coverageIndex.closingTargetsFor(alert.regionCode);
      targets.stateIds.forEach((id) => stateIds.add(id));
      targets.communityIds.forEach((id) => communityIds.add(id));
    }
    return {
      stateIds: [...stateIds],
      communityIds: [...communityIds],
    };
  }

  /**
   * Seeded region codes among `codes` that cannot carry an alert (the
   * country, settlements); unknown codes are not listed.
   */
  async regionCodesWithoutAlerts(codes: string[]): Promise<string[]> {
    await this.ensureCoverageIndex();
    return [...new Set(codes)].filter(
      (code) =>
        this.coverageIndex.has(code) && !this.coverageIndex.carriesAlerts(code),
    );
  }

  /**
   * Applies provider changes. Changes for region codes that no seeded state,
   * district or community answers to are skipped (logged once per code at
   * debug level); repeating a change that is already in effect is a no-op.
   */
  upsert(
    changes: OfficialAlertChange[],
    source: string,
  ): Promise<OfficialAlertUpsertResult> {
    const run = this.upsertQueue.then(() => this.applyChanges(changes, source));
    this.upsertQueue = run.catch(() => undefined);
    return run;
  }

  private async applyChanges(
    changes: OfficialAlertChange[],
    source: string,
  ): Promise<OfficialAlertUpsertResult> {
    await this.ensureCoverageIndex();
    const skipped = new Set<string>();
    const states: OfficialAlertState[] = [];

    for (const [regionCode, regionChanges] of groupByRegion(changes)) {
      if (!this.coverageIndex.carriesAlerts(regionCode)) {
        skipped.add(regionCode);
        this.logUnknownRegionCode(regionCode, source);
        continue;
      }
      const state = this.nextState(regionCode, regionChanges);
      if (state) {
        states.push(state);
      }
    }

    const persisted = await this.repository.applyStates(states);
    await this.publishChanges(persisted, source);
    return {
      changedRegionCodes: persisted.map((change) => change.current.regionCode),
      skippedRegionCodes: [...skipped],
    };
  }

  /**
   * Folds the changes into the region's current alerts; null when nothing
   * changed. A change that occurred before the latest applied change of its
   * own type in the region is a late or replayed delivery and is dropped, so
   * it can neither roll that type's level back nor re-activate it after a
   * later clear; changes of other types do not hold it back.
   */
  private nextState(
    regionCode: string,
    changes: OfficialAlertChange[],
  ): OfficialAlertState | null {
    const existing = this.memory.get(regionCode);
    const previousAlerts = existing?.activeAlerts ?? [];
    const watermarks = existing?.typeUpdatedAt ?? {};
    const ordered = changes
      .filter((change) => !isBeforeTypeWatermark(change, watermarks))
      .sort(
        (left, right) => left.occurredAt.getTime() - right.occurredAt.getTime(),
      );
    if (ordered.length === 0) {
      return null;
    }
    const activeAlerts = ordered.reduce(
      applyOfficialAlertChange,
      previousAlerts,
    );
    if (activeAlerts === previousAlerts) {
      return null;
    }
    const typeUpdatedAt: OfficialAlertTypeWatermarks = { ...watermarks };
    for (const change of ordered) {
      typeUpdatedAt[change.alertType] = change.occurredAt.toISOString();
    }
    const lastOccurredAt = ordered[ordered.length - 1].occurredAt;
    return {
      regionCode,
      regionName: this.coverageIndex.nameOf(regionCode) ?? regionCode,
      ...aggregateActiveAlerts(activeAlerts),
      activeAlerts,
      typeUpdatedAt,
      updatedAt:
        existing && existing.updatedAt > lastOccurredAt
          ? existing.updatedAt
          : lastOccurredAt,
    };
  }

  private async publishChanges(
    changes: PersistedOfficialAlertChange[],
    source: string,
  ): Promise<void> {
    for (const change of changes) {
      const alert = this.decorate(change.current, change.current.version);
      this.memory.set(alert.regionCode, alert);
      await this.publisher.publishRegion(
        alert,
        this.coverageIndex.coverageFor(alert.regionCode),
        source,
      );
    }
    await this.publisher.announceTypeLifecycle(changes);
  }

  private async loadFromDatabase(): Promise<void> {
    const rows = await this.repository.findAll();
    this.memory.clear();
    for (const row of rows) {
      this.memory.set(row.regionCode, this.decorate(row, row.version));
    }
  }

  private async ensureCoverageIndex(): Promise<void> {
    if (this.coverageLoaded) {
      return;
    }
    const regions = await this.regions.find({
      select: {
        id: true,
        name: true,
        type: true,
        parentId: true,
        officialRegionCode: true,
        districtId: true,
      },
      where: [
        { type: RegionType.COUNTRY },
        { type: RegionType.STATE },
        { type: RegionType.DISTRICT },
        { type: RegionType.COMMUNITY },
      ],
    });
    this.coverageIndex = OfficialAlertCoverageIndex.fromRegions(regions);
    this.coverageLoaded = true;
    this.unknownRegionCodesLogged.clear();
  }

  private logUnknownRegionCode(regionCode: string, source: string): void {
    if (this.unknownRegionCodesLogged.has(regionCode)) {
      return;
    }
    this.unknownRegionCodesLogged.add(regionCode);
    this.logger.debug(
      JSON.stringify({
        event: 'official_alert_unknown_region_code',
        source,
        regionCode,
      }),
    );
  }

  private decorate(
    state: OfficialAlertState,
    version: number,
  ): OfficialRegionAlert {
    const activeAlerts = normalizeStoredActiveAlerts(
      state.activeAlerts,
      this.levels,
    );
    const aggregate = aggregateActiveAlerts(activeAlerts);
    return {
      regionCode: state.regionCode,
      regionName: state.regionName,
      ...aggregate,
      activeAlerts,
      typeUpdatedAt: state.typeUpdatedAt ?? {},
      color: OFFICIAL_ALERT_COLORS[aggregate.alertType],
      label: OFFICIAL_ALERT_LABELS[aggregate.alertType],
      paintTargetCodes: this.coverageIndex.paintTargetCodesFor(
        state.regionCode,
      ),
      updatedAt: state.updatedAt,
      version,
    };
  }
}

function isBeforeTypeWatermark(
  change: OfficialAlertChange,
  watermarks: OfficialAlertTypeWatermarks,
): boolean {
  const stored = watermarks[change.alertType];
  if (!stored) {
    return false;
  }
  const storedAt = Date.parse(stored);
  return Number.isFinite(storedAt) && change.occurredAt.getTime() < storedAt;
}

function groupByRegion(
  changes: OfficialAlertChange[],
): Map<string, OfficialAlertChange[]> {
  const grouped = new Map<string, OfficialAlertChange[]>();
  for (const change of changes) {
    const existing = grouped.get(change.regionCode);
    if (existing) {
      existing.push(change);
    } else {
      grouped.set(change.regionCode, [change]);
    }
  }
  return grouped;
}
