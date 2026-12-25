import { Injectable } from '@nestjs/common';
import { OfficialAlertProvider } from './official-alert-provider.interface';

/**
 * Null object for OFFICIAL_ALERT_PROVIDER=none: no alerts are produced and
 * the service keeps serving whatever state is already persisted.
 */
@Injectable()
export class DisabledOfficialAlertProvider implements OfficialAlertProvider {
  readonly name = 'none';

  start(): Promise<void> {
    return Promise.resolve();
  }

  stop(): Promise<void> {
    return Promise.resolve();
  }
}
