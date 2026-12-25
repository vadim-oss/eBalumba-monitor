import { SeedRunner } from '../../../database/seed/seed-runner';
import { LocationAliasIndexService } from '../../../geo/location-alias-index.service';
import { IngestionBootstrap } from '../../../ingestion/ingestion.bootstrap';
import { OfficialAlertService } from '../../../official-alert/official-alert.service';
import { OfficialAlertProviderRunner } from '../../../official-alert/providers/official-alert-provider.runner';
import type { DataSource } from 'typeorm';
import { ThreatDetectionRuleRegistry } from '../../../threat/detection/threat-detection-rule-registry.service';
import { DatabasePhase } from './database.phase';
import { IndexesPhase } from './indexes.phase';
import type { AppConfig } from '../../config/app-config.service';
import { IngestionPhase } from './ingestion.phase';
import { OfficialAlertsPhase } from './official-alerts.phase';
import { ThreatOfficialAllClearService } from '../../../threat/official-all-clear.service';
import { SeedPhase } from './seed.phase';

describe('bootstrap phases', () => {
  it('database phase applies pending migrations and names them', async () => {
    const runMigrations = jest
      .fn()
      .mockResolvedValue([{ name: 'InitialSchema1760000000000' }]);
    const phase = new DatabasePhase({
      runMigrations,
    } as unknown as DataSource);

    await expect(phase.run()).resolves.toBe(
      'Migrations applied: InitialSchema1760000000000',
    );
    expect(runMigrations).toHaveBeenCalledWith({ transaction: 'each' });
  });

  it('database phase reports nothing when the schema is current', async () => {
    const runMigrations = jest.fn().mockResolvedValue([]);
    const phase = new DatabasePhase({
      runMigrations,
    } as unknown as DataSource);

    await expect(phase.run()).resolves.toBeNull();
  });

  it('seed phase runs the seed runner, which logs its own summary', async () => {
    const run = jest
      .fn()
      .mockResolvedValue({ displayDir: './seeds', steps: [] });
    const phase = new SeedPhase({ run } as unknown as SeedRunner);

    await expect(phase.run()).resolves.toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('indexes phase rebuilds the alias index and reports both index sizes', async () => {
    const rebuild = jest.fn().mockResolvedValue({ phrases: 332, regions: 92 });
    const phase = new IndexesPhase(
      { rebuild } as unknown as LocationAliasIndexService,
      {
        getSnapshot: () => ({ all: new Array(99) }),
      } as unknown as ThreatDetectionRuleRegistry,
      { seed: { dir: () => undefined } } as unknown as AppConfig,
    );

    await expect(phase.run()).resolves.toBe(
      'Indexes built: 332 location phrases over 92 regions, 99 detection rules',
    );
    expect(rebuild).toHaveBeenCalledTimes(1);
  });

  it('official alerts phase subscribes the all-clear worker and restores state before starting the provider', async () => {
    const calls: string[] = [];
    const phase = new OfficialAlertsPhase(
      {
        restoreState: () => {
          calls.push('restore');
          return Promise.resolve(2);
        },
      } as unknown as OfficialAlertService,
      {
        providerName: 'demo',
        start: () => {
          calls.push('start');
          return Promise.resolve();
        },
      } as unknown as OfficialAlertProviderRunner,
      {
        subscribeToOfficialAlerts: () => {
          calls.push('subscribe');
        },
      } as unknown as ThreatOfficialAllClearService,
    );

    await expect(phase.run()).resolves.toBe(
      "Official alert provider 'demo' started (2 region states restored)",
    );
    expect(calls).toEqual(['subscribe', 'restore', 'start']);
  });

  it('ingestion phase reports the summary of the ingestion bootstrap', async () => {
    const phase = new IngestionPhase({
      start: () => Promise.resolve('Ingestion started: TELEGRAM (connecting)'),
    } as unknown as IngestionBootstrap);

    await expect(phase.run()).resolves.toBe(
      'Ingestion started: TELEGRAM (connecting)',
    );
  });
});
