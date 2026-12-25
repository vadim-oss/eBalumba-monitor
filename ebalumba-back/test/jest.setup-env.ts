/**
 * Baseline environment for every Jest run, so no spec depends on a local
 * `.env` file. Values are defaults only: variables already exported by the
 * shell or a test runner (for example the PostgreSQL integration runner) win.
 * LangSmith tracing is the exception: it is forced off, so no spec ever sends
 * a run to LangSmith, whatever the shell exports.
 */
const TEST_ENV_DEFAULTS: Readonly<Record<string, string>> = {
  NODE_ENV: 'test',
  PORT: '4100',
  POSTGRES_USER: 'test',
  POSTGRES_PASSWORD: 'test',
  POSTGRES_DB: 'test',
};

for (const [key, value] of Object.entries(TEST_ENV_DEFAULTS)) {
  process.env[key] ??= value;
}

for (const key of [
  'LANGSMITH_TRACING',
  'LANGSMITH_TRACING_V2',
  'LANGCHAIN_TRACING_V2',
  'LANGCHAIN_TRACING',
]) {
  process.env[key] = 'false';
}
