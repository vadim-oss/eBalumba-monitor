import { OfficialAlertService } from '../../../official-alert/official-alert.service';
import { LocationAliasSyncService } from '../location-alias-sync.service';
import { MessageStructureContractSyncService } from '../message-structure-contract-sync.service';
import { RegionGeoSeedService } from '../region-geo-seed.service';
import { resolveSeedDir } from '../seed-files';
import type { SeedContext } from '../seed-step';
import { SourceSeedService } from '../source-seed.service';
import { ThreatDetectionRuleSyncService } from '../threat-detection-rule-sync.service';
import { AliasesStep } from './aliases.step';
import { ContractsStep } from './contracts.step';
import { DetectionRulesStep } from './detection-rules.step';
import { RegionsStep } from './regions.step';
import { SourcesStep } from './sources.step';

const CONTEXT: SeedContext = {
  seedDir: resolveSeedDir('./custom-seeds'),
  displayDir: './custom-seeds',
};

function officialAlerts() {
  return {
    refreshCoverageIndex: jest.fn(async () => undefined),
  };
}

describe('RegionsStep', () => {
  it('is a silent no-op when there is no region seed file', async () => {
    const alerts = officialAlerts();
    const step = new RegionsStep(
      { sync: async () => null } as unknown as RegionGeoSeedService,
      alerts as unknown as OfficialAlertService,
    );

    await expect(step.run(CONTEXT)).resolves.toEqual({
      inserted: 0,
      updated: 0,
      unchanged: 0,
      deleted: 0,
    });
    expect(alerts.refreshCoverageIndex).not.toHaveBeenCalled();
  });

  it('rebuilds the official alert coverage only when regions changed', async () => {
    const alerts = officialAlerts();
    const sync = jest
      .fn()
      .mockResolvedValueOnce({
        regions: 92,
        settlements: 135,
        inserted: 92,
        updated: 0,
        unchanged: 0,
      })
      .mockResolvedValueOnce({
        regions: 92,
        settlements: 135,
        inserted: 0,
        updated: 0,
        unchanged: 92,
      });
    const step = new RegionsStep(
      { sync } as unknown as RegionGeoSeedService,
      alerts as unknown as OfficialAlertService,
    );

    await expect(step.run(CONTEXT)).resolves.toEqual({
      inserted: 92,
      updated: 0,
      unchanged: 0,
      deleted: 0,
    });
    await expect(step.run(CONTEXT)).resolves.toEqual({
      inserted: 0,
      updated: 0,
      unchanged: 92,
      deleted: 0,
    });
    expect(sync).toHaveBeenCalledWith(CONTEXT.seedDir);
    expect(alerts.refreshCoverageIndex).toHaveBeenCalledTimes(1);
  });
});

describe('AliasesStep', () => {
  it('syncs the context seed directory and maps the alias counts', async () => {
    const sync = jest.fn(async () => ({
      loaded: 240,
      inserted: 3,
      updated: 1,
      unchanged: 236,
      skippedMissingRegion: 0,
      settlementAliases: 135,
    }));
    const step = new AliasesStep({
      sync,
    } as unknown as LocationAliasSyncService);

    await expect(step.run(CONTEXT)).resolves.toEqual({
      inserted: 3,
      updated: 1,
      unchanged: 236,
      deleted: 0,
    });
    expect(sync).toHaveBeenCalledWith({ seedDir: CONTEXT.seedDir });
  });
});

describe('DetectionRulesStep', () => {
  it('syncs the context seed directory and maps the rule counts', async () => {
    const sync = jest.fn(async () => ({
      loaded: 99,
      inserted: 0,
      updated: 0,
      unchanged: 99,
      disabled: 2,
    }));
    const step = new DetectionRulesStep({
      sync,
    } as unknown as ThreatDetectionRuleSyncService);

    await expect(step.run(CONTEXT)).resolves.toEqual({
      inserted: 0,
      updated: 0,
      unchanged: 99,
      deleted: 2,
    });
    expect(sync).toHaveBeenCalledWith({ seedDir: CONTEXT.seedDir });
  });
});

describe('SourcesStep', () => {
  it('counts sources that already exist as unchanged', async () => {
    const seed = jest.fn(async () => ({ seeds: 4, inserted: 1 }));
    const step = new SourcesStep({ seed } as unknown as SourceSeedService);

    await expect(step.run(CONTEXT)).resolves.toEqual({
      inserted: 1,
      updated: 0,
      unchanged: 3,
      deleted: 0,
    });
    expect(seed).toHaveBeenCalledWith(CONTEXT.seedDir);
  });
});

describe('ContractsStep', () => {
  it('reports definitions and counts disabled definitions and bindings as removed', async () => {
    const sync = jest.fn(async () => ({
      definitions: 3,
      bindings: 3,
      inserted: 1,
      updated: 1,
      unchanged: 1,
      bindingsInserted: 1,
      bindingsUpdated: 1,
      bindingsDisabled: 1,
      definitionsDisabled: 1,
      skippedMissingSource: 0,
    }));
    const step = new ContractsStep({
      sync,
    } as unknown as MessageStructureContractSyncService);

    await expect(step.run(CONTEXT)).resolves.toEqual({
      inserted: 1,
      updated: 1,
      unchanged: 1,
      deleted: 2,
    });
    expect(sync).toHaveBeenCalledWith({ seedDir: CONTEXT.seedDir });
  });
});
