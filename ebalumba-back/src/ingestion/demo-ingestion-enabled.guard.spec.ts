import { NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import type { AppConfig } from '../common/config/app-config.service';
import { DemoIngestionController } from './demo-ingestion.controller';
import { DemoIngestionEnabledGuard } from './demo-ingestion-enabled.guard';

function guard(enabled: boolean): DemoIngestionEnabledGuard {
  return new DemoIngestionEnabledGuard({
    demoIngestionEnabled: () => enabled,
  } as unknown as AppConfig);
}

describe('DemoIngestionEnabledGuard', () => {
  it('lets requests through when DEMO_INGESTION_ENABLED is true', () => {
    expect(guard(true).canActivate()).toBe(true);
  });

  it('answers 404 when DEMO_INGESTION_ENABLED is false', () => {
    expect(() => guard(false).canActivate()).toThrow(NotFoundException);
  });

  it('guards every route of the demo ingestion controller', () => {
    const guards =
      (Reflect.getMetadata(GUARDS_METADATA, DemoIngestionController) as
        unknown[] | undefined) ?? [];
    expect(guards).toContain(DemoIngestionEnabledGuard);
  });
});
