import { Injectable } from '@nestjs/common';
import { OfficialAlertService } from '../../../official-alert/official-alert.service';
import { OfficialAlertProviderRunner } from '../../../official-alert/providers/official-alert-provider.runner';
import { ThreatOfficialAllClearService } from '../../../threat/official-all-clear.service';
import { BootstrapPhase } from '../bootstrap-phase';

/**
 * Subscribes the all-clear worker to official alert lifecycle notices,
 * restores the persisted official alert state over the seeded regions, then
 * starts the configured provider, whose first changes therefore resolve
 * their region codes and coverage and reach the subscriber.
 */
@Injectable()
export class OfficialAlertsPhase implements BootstrapPhase {
  readonly name = 'official-alerts';

  constructor(
    private readonly officialAlerts: OfficialAlertService,
    private readonly provider: OfficialAlertProviderRunner,
    private readonly allClear: ThreatOfficialAllClearService,
  ) {}

  async run(): Promise<string> {
    this.allClear.subscribeToOfficialAlerts();
    const restored = await this.officialAlerts.restoreState();
    await this.provider.start();
    return (
      `Official alert provider '${this.provider.providerName}' started ` +
      `(${restored} region states restored)`
    );
  }
}
