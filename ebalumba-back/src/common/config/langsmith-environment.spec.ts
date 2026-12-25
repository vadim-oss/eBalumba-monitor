import { CallbackManager } from '@langchain/core/callbacks/manager';
import { buildConfiguration } from './configuration';
import { parseEnv } from './env.schema';
import {
  exportLangSmithEnvironment,
  type LangSmithSettings,
} from './langsmith-environment';

const REQUIRED = {
  POSTGRES_USER: 'ebalumba',
  POSTGRES_PASSWORD: 'secret',
  POSTGRES_DB: 'ebalumba',
};

const OFF: LangSmithSettings = {
  enabled: false,
  apiKey: '',
  project: 'ebalumba',
  endpoint: null,
};
const ON: LangSmithSettings = {
  enabled: true,
  apiKey: 'lsv2-test',
  project: 'ebalumba-dev',
  endpoint: 'https://eu.api.smith.langchain.com',
};

const LANGSMITH_KEYS = [
  'LANGSMITH_TRACING',
  'LANGSMITH_TRACING_V2',
  'LANGCHAIN_TRACING_V2',
  'LANGCHAIN_TRACING',
  'LANGSMITH_API_KEY',
  'LANGSMITH_PROJECT',
  'LANGSMITH_ENDPOINT',
] as const;

/** Handler names LangChain attaches to a run started with no callbacks. */
function handlersOfANewRun(): string[] {
  const manager = CallbackManager.configure(
    undefined,
    undefined,
    ['understanding'],
    undefined,
    { rawMessageId: 'raw-1' },
  );
  return manager?.handlers.map((handler) => handler.name) ?? [];
}

describe('LangSmith settings', () => {
  it('are off by default, filed under the ebalumba project', () => {
    expect(buildConfiguration(parseEnv(REQUIRED)).tracing).toEqual(OFF);
  });

  it('need the API key when tracing is on', () => {
    expect(() => parseEnv({ ...REQUIRED, LANGSMITH_TRACING: 'true' })).toThrow(
      /LANGSMITH_API_KEY is required when LANGSMITH_TRACING=true/,
    );
    expect(
      buildConfiguration(
        parseEnv({
          ...REQUIRED,
          LANGSMITH_TRACING: 'true',
          LANGSMITH_API_KEY: 'lsv2-test',
          LANGSMITH_ENDPOINT: 'https://eu.api.smith.langchain.com',
        }),
      ).tracing,
    ).toEqual({ ...ON, project: 'ebalumba' });
    expect(() =>
      parseEnv({ ...REQUIRED, LANGSMITH_ENDPOINT: 'not a url' }),
    ).toThrow(/LANGSMITH_ENDPOINT/);
  });
});

describe('exportLangSmithEnvironment', () => {
  it('switches every tracing variable off, including the older names set in the shell', () => {
    const target: Record<string, string | undefined> = {
      LANGCHAIN_TRACING_V2: 'true',
      LANGCHAIN_TRACING: 'true',
    };
    exportLangSmithEnvironment(OFF, target);
    expect(target).toEqual({
      LANGSMITH_TRACING: 'false',
      LANGSMITH_TRACING_V2: 'false',
      LANGCHAIN_TRACING_V2: 'false',
      LANGCHAIN_TRACING: 'false',
    });
  });

  it('exports key, project and endpoint when tracing is on', () => {
    const target: Record<string, string | undefined> = {};
    exportLangSmithEnvironment(ON, target);
    expect(target).toMatchObject({
      LANGSMITH_TRACING: 'true',
      LANGSMITH_API_KEY: 'lsv2-test',
      LANGSMITH_PROJECT: 'ebalumba-dev',
      LANGSMITH_ENDPOINT: 'https://eu.api.smith.langchain.com',
    });
    const withoutEndpoint: Record<string, string | undefined> = {};
    exportLangSmithEnvironment({ ...ON, endpoint: null }, withoutEndpoint);
    expect(withoutEndpoint).not.toHaveProperty('LANGSMITH_ENDPOINT');
  });

  describe('as seen by LangChain', () => {
    let saved: Record<string, string | undefined>;
    beforeEach(() => {
      saved = Object.fromEntries(
        LANGSMITH_KEYS.map((key) => [key, process.env[key]]),
      );
    });
    afterEach(() => {
      for (const key of LANGSMITH_KEYS) {
        if (saved[key] === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = saved[key];
        }
      }
    });

    it('attaches no tracer while tracing is off (Jest forces it off)', () => {
      expect(process.env.LANGSMITH_TRACING).toBe('false');
      exportLangSmithEnvironment(OFF);
      expect(handlersOfANewRun()).toEqual([]);
    });

    it('attaches the LangChain tracer when tracing is on', () => {
      exportLangSmithEnvironment(ON);
      expect(handlersOfANewRun()).toContain('langchain_tracer');
    });
  });
});
