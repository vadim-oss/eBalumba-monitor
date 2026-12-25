import { Injectable, Logger } from '@nestjs/common';
import { SseService } from '../delivery/sse.service';
import { serializeError } from '../common/logging/error-serialize';
import type { PersistedOfficialAlertChange } from './official-alert.repository';
import { OfficialRegionAlert } from './official-region-alert.interface';
import { OfficialAlertCoverage } from './official-alert-coverage';
import { toPublicOfficialAlert } from './official-alert-public';
import {
  noticesFromOfficialAlertTypeChanges,
  OfficialAlertTypeLifecycleNotice,
} from './official-alert-type-changes';

export type OfficialAlertTypeLifecycleListener = (
  notices: OfficialAlertTypeLifecycleNotice[],
) => Promise<void>;

/**
 * Outbound side of the official alert layer: publishes each changed region
 * as `official-alert.updated` over SSE and tells the registered listeners
 * (the threat all-clear) which alert types started or ended where. A failing
 * listener is logged and does not stop the others.
 */
@Injectable()
export class OfficialAlertPublisher {
  private readonly logger = new Logger(OfficialAlertPublisher.name);
  private readonly listeners: OfficialAlertTypeLifecycleListener[] = [];

  constructor(private readonly sse: SseService) {}

  registerTypeLifecycleListener(
    listener: OfficialAlertTypeLifecycleListener,
  ): void {
    this.listeners.push(listener);
  }

  async publishRegion(
    alert: OfficialRegionAlert,
    coverage: OfficialAlertCoverage[],
    source: string,
  ): Promise<void> {
    await this.sse.publishOfficialAlertUpdated(
      toPublicOfficialAlert(alert, coverage),
    );
    this.logger.log(
      JSON.stringify({
        event: 'official_alert_changed',
        source,
        regionCode: alert.regionCode,
        alertType: alert.alertType,
        alertLevel: alert.alertLevel,
        active: alert.active,
        version: alert.version,
      }),
    );
  }

  async announceTypeLifecycle(
    changes: PersistedOfficialAlertChange[],
  ): Promise<void> {
    if (this.listeners.length === 0) {
      return;
    }
    const notices = changes.flatMap((change) =>
      noticesFromOfficialAlertTypeChanges({
        officialRegionCode: change.current.regionCode,
        at: change.current.updatedAt,
        typeUpdatedAt: change.current.typeUpdatedAt,
        previous: change.previous?.activeAlerts,
        current: change.current.activeAlerts,
      }),
    );
    if (notices.length === 0) {
      return;
    }
    for (const listener of this.listeners) {
      try {
        await listener(notices);
      } catch (error) {
        this.logger.error(
          JSON.stringify({
            event: 'official_alert_type_lifecycle_listener_failed',
            error: serializeError(error),
          }),
        );
      }
    }
  }
}
