import type { ScenarioApi } from '../../demo-scenario/scenario-api';
import type {
  ScenarioEventStream,
  ScenarioRunOptions,
  ScenarioSummary,
} from '../../demo-scenario/scenario-runner';
import { DEMO_SCENARIO_STEPS } from '../../demo-scenario/scenario-steps';
import type { CliIo } from '../cli-command';
import { CliUsageError } from '../cli-command';
import {
  DEFAULT_SCENARIO_BASE_URL,
  DemoScenarioCommand,
  parseDemoScenarioArgs,
  type DemoScenarioPorts,
} from './demo-scenario.command';

function io(): CliIo & { lines: string[] } {
  const lines: string[] = [];
  return {
    cwd: '.',
    lines,
    stdout: (line) => lines.push(line),
    stderr: (line) => lines.push(line),
  };
}

function ports(summary: Partial<ScenarioSummary> = {}) {
  const health = jest.fn().mockResolvedValue({ status: 'ok' });
  const run = jest.fn(
    (options: ScenarioRunOptions): Promise<ScenarioSummary> => {
      options.reporter.finished({
        results: [],
        passed: 0,
        failed: 0,
        skipped: 0,
      });
      return Promise.resolve({
        results: [],
        passed: DEMO_SCENARIO_STEPS.length - 1,
        failed: 0,
        skipped: 1,
        ...summary,
      });
    },
  );
  const api = jest.fn(() => ({ health }) as unknown as ScenarioApi);
  const stream = jest.fn(() => ({}) as ScenarioEventStream);
  const value: DemoScenarioPorts = {
    api,
    stream,
    run,
    webhookSecret: () => 'from-env',
    port: () => 4100,
    pause: () => Promise.resolve(),
  };
  return { value, run, health, api, stream };
}

describe('parseDemoScenarioArgs', () => {
  it('defaults to the local backend, normal pace and the environment secret', () => {
    expect(parseDemoScenarioArgs([], () => 'env-secret')).toEqual({
      baseUrl: DEFAULT_SCENARIO_BASE_URL,
      fast: false,
      webhookSecret: 'env-secret',
    });
  });

  it('takes --base-url (trailing slash dropped), --fast and --webhook-secret', () => {
    expect(
      parseDemoScenarioArgs(
        [
          '--base-url',
          'http://backend:4100/api/v1/',
          '--fast',
          '--webhook-secret',
          'cli-secret',
        ],
        () => 'env-secret',
      ),
    ).toEqual({
      baseUrl: 'http://backend:4100/api/v1',
      fast: true,
      webhookSecret: 'cli-secret',
    });
  });

  it('rejects a base URL that is not http(s) and unknown options', () => {
    expect(() =>
      parseDemoScenarioArgs(['--base-url', 'localhost:4100'], () => ''),
    ).toThrow(CliUsageError);
    expect(() => parseDemoScenarioArgs(['--slow'], () => '')).toThrow(
      CliUsageError,
    );
  });
});

describe('DemoScenarioCommand', () => {
  it('runs every scenario step against the given backend and exits 0 when all checks pass', async () => {
    const { value, run, api, stream } = ports();
    const output = io();

    await expect(
      new DemoScenarioCommand(value).run(['--fast'], output),
    ).resolves.toBe(0);

    const options = run.mock.calls[0][0];
    expect(api).toHaveBeenCalledWith(DEFAULT_SCENARIO_BASE_URL);
    expect(stream).toHaveBeenCalledWith(DEFAULT_SCENARIO_BASE_URL);
    expect(options).toMatchObject({
      steps: DEMO_SCENARIO_STEPS,
      fast: true,
      webhookSecret: 'from-env',
    });
    expect(output.lines.some((line) => line.includes('0 failed'))).toBe(true);
  });

  it('talks to the local backend on PORT when no --base-url is given', async () => {
    const { value, api } = ports();
    value.port = () => 5100;

    await new DemoScenarioCommand(value).run([], io());

    expect(api).toHaveBeenCalledWith('http://127.0.0.1:5100/api/v1');
  });

  it('exits 1 when a check failed', async () => {
    const { value } = ports({ failed: 1 });

    await expect(new DemoScenarioCommand(value).run([], io())).resolves.toBe(1);
  });

  it('explains how to start the backend when it does not answer', async () => {
    const { value, health, run } = ports();
    health.mockRejectedValue(
      Object.assign(new Error('fetch failed'), {
        cause: { code: 'ECONNREFUSED' },
      }),
    );

    await expect(new DemoScenarioCommand(value).run([], io())).rejects.toThrow(
      /no backend answers at http:\/\/127\.0\.0\.1:4100\/api\/v1 \(fetch failed: ECONNREFUSED\); start it first/,
    );
    expect(run).not.toHaveBeenCalled();
    expect(health).toHaveBeenCalledTimes(5);
  });

  it('waits for a backend that answers after a few attempts', async () => {
    const { value, health, run } = ports();
    health
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValue({ status: 'ok' });

    await expect(new DemoScenarioCommand(value).run([], io())).resolves.toBe(0);
    expect(run).toHaveBeenCalled();
  });
});
