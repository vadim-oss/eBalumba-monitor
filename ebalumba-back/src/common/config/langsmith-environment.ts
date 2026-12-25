/** Validated LangSmith settings (`LANGSMITH_*` in `env.schema.ts`). */
export interface LangSmithSettings {
  enabled: boolean;
  apiKey: string;
  project: string;
  /** Null = the LangSmith SDK default (the hosted service). */
  endpoint: string | null;
}

/**
 * Every variable LangChain accepts as the tracing switch. LangChain turns
 * tracing on when any of them is `true`, so all of them are written: a stray
 * variable with an older name in the shell cannot enable tracing behind the schema's back.
 */
const TRACING_SWITCHES = [
  'LANGSMITH_TRACING',
  'LANGSMITH_TRACING_V2',
  'LANGCHAIN_TRACING_V2',
  'LANGCHAIN_TRACING',
] as const;

type Environment = Record<string, string | undefined>;

/**
 * Writes the validated LangSmith settings into the environment, where
 * LangChain's callback system reads them on every run: with tracing on it
 * attaches its `LangChainTracer`, which sends runs (with their run name, tags
 * and metadata) to `LANGSMITH_PROJECT`. Nothing in the backend talks to
 * LangSmith itself. With tracing off (the default) no tracer is attached, so
 * runs cost no extra work and open no connection.
 *
 * Called once, from the `ConfigModule` loader in `configuration.ts`, so the
 * schema default `LANGSMITH_PROJECT=ebalumba` also applies when the variable
 * is unset.
 */
export function exportLangSmithEnvironment(
  settings: LangSmithSettings,
  target: Environment = process.env,
): void {
  const tracing = settings.enabled ? 'true' : 'false';
  for (const name of TRACING_SWITCHES) {
    target[name] = tracing;
  }
  if (!settings.enabled) {
    return;
  }
  target.LANGSMITH_API_KEY = settings.apiKey;
  target.LANGSMITH_PROJECT = settings.project;
  if (settings.endpoint) {
    target.LANGSMITH_ENDPOINT = settings.endpoint;
  }
}
