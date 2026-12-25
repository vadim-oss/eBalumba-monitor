import { Logger } from '@nestjs/common';
import { ApplicationBootstrap } from './application-bootstrap.service';
import { BootstrapPhase } from './bootstrap-phase';

function phase(
  name: string,
  calls: string[],
  result: string | null = null,
  delayMs = 0,
): BootstrapPhase {
  return {
    name,
    run: async () => {
      calls.push(`${name}:start`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      calls.push(`${name}:end`);
      return result;
    },
  };
}

describe('ApplicationBootstrap', () => {
  let logSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(Logger.prototype, 'debug').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('runs every phase in order, each awaited before the next', async () => {
    const calls: string[] = [];
    const bootstrap = new ApplicationBootstrap([
      phase('database', calls, null, 5),
      phase('seed', calls),
      phase('workers', calls),
    ]);

    await bootstrap.onApplicationBootstrap();

    expect(calls).toEqual([
      'database:start',
      'database:end',
      'seed:start',
      'seed:end',
      'workers:start',
      'workers:end',
    ]);
  });

  it('logs the summary line of each phase that returns one', async () => {
    const calls: string[] = [];
    const bootstrap = new ApplicationBootstrap([
      phase('seed', calls, null),
      phase('indexes', calls, 'Indexes built: 3 location phrases'),
    ]);

    await bootstrap.run();

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledWith('Indexes built: 3 location phrases');
  });

  it('aborts startup on the first failing phase', async () => {
    const calls: string[] = [];
    const failure = new Error('seed file invalid');
    const bootstrap = new ApplicationBootstrap([
      phase('database', calls),
      { name: 'seed', run: () => Promise.reject(failure) },
      phase('ingestion', calls),
    ]);

    await expect(bootstrap.run()).rejects.toBe(failure);

    expect(calls).toEqual(['database:start', 'database:end']);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('"phase":"seed"'),
    );
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('seed file invalid'),
    );
  });
});
