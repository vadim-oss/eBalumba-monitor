import { Inject, Injectable, OnApplicationShutdown } from '@nestjs/common';
import {
  OFFICIAL_ALERT_PROVIDER,
  type OfficialAlertProvider,
} from './official-alert-provider.interface';

/**
 * Owns the lifecycle of the selected provider. `start()` is called by the
 * application bootstrap after seeding and state restore, so the first
 * provider changes resolve their region codes; shutdown stops it.
 */
@Injectable()
export class OfficialAlertProviderRunner implements OnApplicationShutdown {
  constructor(
    @Inject(OFFICIAL_ALERT_PROVIDER)
    private readonly provider: OfficialAlertProvider,
  ) {}

  get providerName(): string {
    return this.provider.name;
  }

  start(): Promise<void> {
    return this.provider.start();
  }

  onApplicationShutdown(): Promise<void> {
    return this.provider.stop();
  }
}
