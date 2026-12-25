import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { OfficialRegionAlertEntity } from './entities/official-region-alert.entity';
import {
  OfficialActiveAlertItem,
  OfficialAlertState,
  type OfficialAlertTypeWatermarks,
} from './official-region-alert.interface';

export interface PersistedOfficialAlertChange {
  previous: OfficialRegionAlertEntity | null;
  current: OfficialRegionAlertEntity;
}

@Injectable()
export class OfficialAlertRepository {
  constructor(
    @InjectRepository(OfficialRegionAlertEntity)
    private readonly alerts: Repository<OfficialRegionAlertEntity>,
  ) {}

  async findAll(): Promise<OfficialRegionAlertEntity[]> {
    return this.alerts.find({ order: { regionName: 'ASC' } });
  }

  /**
   * Upserts the given region states and returns only the rows that actually
   * changed, each with its version incremented. Unchanged states are skipped
   * so repeated provider updates do not produce new versions or SSE events.
   */
  async applyStates(
    states: OfficialAlertState[],
  ): Promise<PersistedOfficialAlertChange[]> {
    if (states.length === 0) {
      return [];
    }

    const existing = await this.alerts.find({
      where: { regionCode: In(states.map((state) => state.regionCode)) },
    });
    const existingByCode = new Map(
      existing.map((row) => [row.regionCode, row]),
    );

    const changes: PersistedOfficialAlertChange[] = [];
    for (const state of states) {
      const previous = existingByCode.get(state.regionCode) ?? null;
      if (previous && !hasStateChanged(previous, state)) {
        continue;
      }
      const current = this.alerts.create({
        regionCode: state.regionCode,
        regionName: state.regionName,
        alertType: state.alertType,
        alertLevel: state.alertLevel,
        active: state.active,
        activeAlerts: state.activeAlerts,
        typeUpdatedAt: state.typeUpdatedAt ?? {},
        updatedAt: state.updatedAt,
        version: (previous?.version ?? 0) + 1,
      });
      changes.push({ previous, current });
    }

    if (changes.length > 0) {
      await this.alerts.save(changes.map((change) => change.current));
    }
    return changes;
  }
}

/**
 * A changed alertLevel must bump the version and publish SSE even when the
 * primary alertType stays the same (e.g. Yellow SEVERE_WEATHER escalating to
 * Red SEVERE_WEATHER).
 */
export function hasStateChanged(
  previous: OfficialRegionAlertEntity,
  next: OfficialAlertState,
): boolean {
  return (
    previous.regionName !== next.regionName ||
    previous.alertType !== next.alertType ||
    (previous.alertLevel ?? null) !== (next.alertLevel ?? null) ||
    previous.active !== next.active ||
    previous.updatedAt.getTime() !== next.updatedAt.getTime() ||
    serializeActiveAlerts(previous.activeAlerts ?? []) !==
      serializeActiveAlerts(next.activeAlerts) ||
    serializeWatermarks(previous.typeUpdatedAt ?? {}) !==
      serializeWatermarks(next.typeUpdatedAt ?? {})
  );
}

function serializeActiveAlerts(alerts: OfficialActiveAlertItem[]): string {
  return JSON.stringify(alerts);
}

/** Key order independent: jsonb does not keep the insertion order. */
function serializeWatermarks(watermarks: OfficialAlertTypeWatermarks): string {
  return JSON.stringify(
    Object.entries(watermarks).sort(([left], [right]) =>
      left.localeCompare(right),
    ),
  );
}
