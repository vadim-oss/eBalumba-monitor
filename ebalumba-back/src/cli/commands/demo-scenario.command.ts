import { DEFAULT_PORT, parseEnvSubset } from '../../common/config/env.schema';
import { ConsoleScenarioReporter } from '../../demo-scenario/console-reporter';
import { HttpScenarioApi } from '../../demo-scenario/http-scenario-api';
import type { ScenarioApi } from '../../demo-scenario/scenario-api';
import {
  runDemoScenario,
  type ScenarioEventStream,
  type ScenarioRunOptions,
  type ScenarioSummary,
} from '../../demo-scenario/scenario-runner';
import { DEMO_SCENARIO_STEPS } from '../../demo-scenario/scenario-steps';
import { SseRecorder } from '../../demo-scenario/sse-recorder';
import { parseCliArgs } from '../cli-args';
import {
  CliExitCode,
  CliUsageError,
  type CliCommand,
  type CliExitCodeValue,
  type CliIo,
} from '../cli-command';

/**
 * The local backend on `port`. IPv4 loopback rather than `localhost`: Node
 * resolves `localhost` to `::1` first, and Docker Desktop's IPv6 port
 * forward can hang or reset while the IPv4 one answers.
 */
export function scenarioBaseUrl(port: number): string {
  return `http://127.0.0.1:${port}/api/v1`;
}

/** The base URL when neither `--base-url` nor `PORT` is set. */
export const DEFAULT_SCENARIO_BASE_URL = scenarioBaseUrl(DEFAULT_PORT);

/** Health probes before giving up: a container that just started may reset the first connections. */
const HEALTH_ATTEMPTS = 5;
const HEALTH_RETRY_MS = 2000;

export interface DemoScenarioArgs {
  baseUrl: string;
  fast: boolean;
  webhookSecret: string;
}

/** Everything the command needs from the outside world (replaced in specs). */
export interface DemoScenarioPorts {
  api(baseUrl: string): ScenarioApi;
  stream(baseUrl: string): ScenarioEventStream;
  run(options: ScenarioRunOptions): Promise<ScenarioSummary>;
  /** OFFICIAL_ALERT_WEBHOOK_SECRET from the environment or `.env`. */
  webhookSecret(): string;
  /** PORT from the environment or `.env`: the port of the local backend. */
  port(): number;
  pause(ms: number): Promise<void>;
}

const productionPorts: DemoScenarioPorts = {
  api: (baseUrl) => new HttpScenarioApi(baseUrl),
  stream: (baseUrl) => new SseRecorder(`${baseUrl}/stream`),
  run: runDemoScenario,
  webhookSecret: () =>
    parseEnvSubset(['OFFICIAL_ALERT_WEBHOOK_SECRET'])
      .OFFICIAL_ALERT_WEBHOOK_SECRET,
  port: () => parseEnvSubset(['PORT']).PORT,
  pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/**
 * `--webhook-secret` overrides OFFICIAL_ALERT_WEBHOOK_SECRET (prefer the
 * variable: a command-line value is visible in the process list); without
 * `--base-url` the backend is the local one on `PORT`.
 */
export function parseDemoScenarioArgs(
  args: readonly string[],
  defaultWebhookSecret: () => string,
  defaultBaseUrl: string = DEFAULT_SCENARIO_BASE_URL,
): DemoScenarioArgs {
  const { values } = parseCliArgs(args, {
    options: {
      'base-url': { type: 'string' },
      fast: { type: 'boolean' },
      'webhook-secret': { type: 'string' },
    },
  });
  const baseUrl = (values['base-url'] ?? defaultBaseUrl).replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+/.test(baseUrl)) {
    throw new CliUsageError(
      '--base-url must be an http(s) URL such as http://127.0.0.1:4100/api/v1.',
    );
  }
  return {
    baseUrl,
    fast: values.fast ?? false,
    webhookSecret: values['webhook-secret'] ?? defaultWebhookSecret(),
  };
}

/**
 * demo:scenario: drives a running backend through the scripted walkthrough
 * (deterministic detection, aliases, merging sources, route roles, reply
 * context, the trusted wire contract, relay lines, advisories, all-clear,
 * homonyms, source edits, the signed official alert webhook, the LLM path),
 * prints what happened and where to look after every step, verifies each
 * expectation through the public API and exits 1 when any check fails.
 */
export class DemoScenarioCommand implements CliCommand {
  constructor(private readonly ports: DemoScenarioPorts = productionPorts) {}

  describe(): string {
    return 'Posts the scripted demo messages to a running backend, explains each step and verifies the outcome (exit 1 on any failed check).';
  }

  usage(): string {
    return '[--base-url <url>] [--fast] [--webhook-secret <secret>]';
  }

  async run(args: readonly string[], io: CliIo): Promise<CliExitCodeValue> {
    const parsed = parseDemoScenarioArgs(
      args,
      () => this.ports.webhookSecret(),
      scenarioBaseUrl(this.ports.port()),
    );
    const api = this.ports.api(parsed.baseUrl);
    await this.waitForBackend(api, parsed.baseUrl);
    const summary = await this.ports.run({
      api,
      steps: DEMO_SCENARIO_STEPS,
      reporter: new ConsoleScenarioReporter((line) => io.stdout(line)),
      fast: parsed.fast,
      webhookSecret: parsed.webhookSecret,
      stream: this.ports.stream(parsed.baseUrl),
    });
    return summary.failed === 0 ? CliExitCode.SUCCESS : CliExitCode.FAILURE;
  }

  private async waitForBackend(api: ScenarioApi, baseUrl: string) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await api.health();
        return;
      } catch (error) {
        if (attempt >= HEALTH_ATTEMPTS) {
          throw new Error(
            `no backend answers at ${baseUrl} (${describeError(error)}); start it first (npm run start:dev or docker compose up).`,
          );
        }
        await this.ports.pause(HEALTH_RETRY_MS);
      }
    }
  }
}

function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const cause = (error as { cause?: { code?: unknown } }).cause;
  return typeof cause?.code === 'string'
    ? `${error.message}: ${cause.code}`
    : error.message;
}
