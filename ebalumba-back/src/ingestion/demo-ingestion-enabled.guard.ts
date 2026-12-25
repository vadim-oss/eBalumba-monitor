import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { AppConfig } from '../common/config/app-config.service';

/**
 * Answers 404 on every demo ingestion route when `DEMO_INGESTION_ENABLED` is
 * false, so a deployment without the demo routes looks like one that never
 * had them.
 */
@Injectable()
export class DemoIngestionEnabledGuard implements CanActivate {
  constructor(private readonly appConfig: AppConfig) {}

  canActivate(): boolean {
    if (!this.appConfig.demoIngestionEnabled()) {
      throw new NotFoundException();
    }
    return true;
  }
}
