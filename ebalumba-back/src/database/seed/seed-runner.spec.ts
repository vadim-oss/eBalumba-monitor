import { Logger } from '@nestjs/common';
import { AppConfig } from '../../common/config/app-config.service';
import { formatSeedSummary, SeedRunner } from './seed-runner';
import { resolveSeedDir } from './seed-files';
import {
  SeedContext,
  SeedStep,
  SeedStepResult,
  seedStepResult,
} from './seed-step';

function configWithDir(dir: string): AppConfig {
  return { seed: { dir: () => dir } } as unknown as AppConfig;
}

function recordingStep(
  name: string,
  result: SeedStepResult,
  calls: string[],
): SeedStep {
  return {
    name,
    run: jest.fn(async () => {
      calls.push(`${name}:start`);
      await Promise.resolve();
      calls.push(`${name}:end`);
      return result;
    }),
  };
}

describe('SeedRunner', () => {
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
  });

  it('runs every step in declared order, each awaited before the next', async () => {
    const calls: string[] = [];
    const runner = new SeedRunner(
      [
        recordingStep('regions', seedStepResult({ inserted: 2 }), calls),
        recordingStep('aliases', seedStepResult({ inserted: 3 }), calls),
        recordingStep('sources', seedStepResult({ unchanged: 1 }), calls),
      ],
      configWithDir('./seeds'),
    );

    await runner.run();

    expect(calls).toEqual([
      'regions:start',
      'regions:end',
      'aliases:start',
      'aliases:end',
      'sources:start',
      'sources:end',
    ]);
  });

  it('passes the resolved seed directory and the configured label to each step', async () => {
    const run = jest.fn(async () => seedStepResult({ unchanged: 1 }));
    const runner = new SeedRunner(
      [{ name: 'regions', run }],
      configWithDir('./custom-seeds'),
    );

    await runner.run();

    expect(run).toHaveBeenCalledWith<[SeedContext]>({
      seedDir: resolveSeedDir('./custom-seeds'),
      displayDir: './custom-seeds',
    });
  });

  it('logs exactly one summary line per run', async () => {
    const runner = new SeedRunner(
      [
        recordingStep('regions', seedStepResult({ unchanged: 92 }), []),
        recordingStep('aliases', seedStepResult({ unchanged: 240 }), []),
      ],
      configWithDir('./seeds'),
    );

    const summary = await runner.run();

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledWith(
      'Seed completed from ./seeds: regions 92 (unchanged), aliases 240 (unchanged)',
    );
    expect(summary.steps.map((report) => report.name)).toEqual([
      'regions',
      'aliases',
    ]);
  });

  it('stops at the first failing step and logs no summary', async () => {
    const laterRun = jest.fn(async () => seedStepResult());
    const later: SeedStep = { name: 'sources', run: laterRun };
    const runner = new SeedRunner(
      [
        {
          name: 'regions',
          run: () => Promise.reject(new Error('invalid regions.geo.json')),
        },
        later,
      ],
      configWithDir('./seeds'),
    );

    await expect(runner.run()).rejects.toThrow('invalid regions.geo.json');
    expect(laterRun).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
  });
});

describe('formatSeedSummary', () => {
  it('reports inserted, updated and removed rows next to the total', () => {
    expect(
      formatSeedSummary({
        displayDir: './seeds',
        steps: [
          { name: 'regions', result: seedStepResult({ unchanged: 92 }) },
          {
            name: 'aliases',
            result: seedStepResult({ inserted: 3, unchanged: 237 }),
          },
          {
            name: 'rules',
            result: seedStepResult({ updated: 2, unchanged: 97, deleted: 1 }),
          },
          { name: 'sources', result: seedStepResult({ inserted: 4 }) },
        ],
      }),
    ).toBe(
      'Seed completed from ./seeds: regions 92 (unchanged), aliases 240 (+3), ' +
        'rules 99 (2 updated, 1 removed), sources 4 (+4)',
    );
  });

  it('leaves out steps that had nothing to seed', () => {
    expect(
      formatSeedSummary({
        displayDir: './seeds',
        steps: [
          { name: 'regions', result: seedStepResult({ unchanged: 92 }) },
          { name: 'contracts', result: seedStepResult() },
        ],
      }),
    ).toBe('Seed completed from ./seeds: regions 92 (unchanged)');
  });

  it('keeps a step that only removed rows', () => {
    expect(
      formatSeedSummary({
        displayDir: './seeds',
        steps: [{ name: 'rules', result: seedStepResult({ deleted: 2 }) }],
      }),
    ).toBe('Seed completed from ./seeds: rules 0 (2 removed)');
  });

  it('says so when no step had anything to seed', () => {
    expect(
      formatSeedSummary({
        displayDir: '/srv/seeds',
        steps: [{ name: 'regions', result: seedStepResult() }],
      }),
    ).toBe('Seed completed from /srv/seeds: nothing to seed');
  });
});
