import { readFileSync } from 'fs';
import { join } from 'path';
import { BACKEND_ROOT } from '../backend-root';
import { ENV_KEYS } from './env.schema';
import {
  envExampleDescriptions,
  envVariableReferences,
  renderEnvReference,
  replaceEnvReference,
} from './env-reference';

const ENV_EXAMPLE = readFileSync(join(BACKEND_ROOT, '.env.example'), 'utf8');

function referenceOf(key: string) {
  return envVariableReferences(ENV_EXAMPLE).find((row) => row.key === key);
}

describe('env reference', () => {
  it('lists every schema variable once, in schema order', () => {
    expect(envVariableReferences(ENV_EXAMPLE).map((row) => row.key)).toEqual(
      ENV_KEYS,
    );
  });

  it.each([
    ['PORT', 'integer > 0', '`4100`'],
    ['LOG_FILE_MAX_FILES', 'integer >= 0', '`5`'],
    ['RAG_AUTO_RESOLVE_THRESHOLD', 'number 0..1', '`0.95`'],
    ['AI_ENABLED', 'boolean', '`false`'],
    ['LOG_LEVEL', 'error \\| warn \\| log \\| debug \\| verbose', '`log`'],
    ['AI_OPENAI_BASE_URL', 'URL', '`https://api.openai.com/v1`'],
    ['AI_MODEL', 'string', '(empty)'],
    ['POSTGRES_DB', 'string', null],
  ])(
    'derives the type and default of %s from the schema',
    (key, type, value) => {
      expect(referenceOf(key)).toMatchObject({ type, defaultValue: value });
    },
  );

  it('takes descriptions from the comment above each .env.example line', () => {
    const descriptions = envExampleDescriptions(
      '# First.\nA=1\n\nB=2\n# Third.\nC=\n',
    );
    expect([...descriptions.entries()]).toEqual([
      ['A', 'First.'],
      ['C', 'Third.'],
    ]);
  });

  it('fails for a variable without a description', () => {
    expect(() => envVariableReferences('PORT=4100\n')).toThrow(
      'has no one-line comment',
    );
  });

  it('escapes pipes in descriptions so the table keeps four columns', () => {
    const table = renderEnvReference(ENV_EXAMPLE);
    const rows = table.split('\n').filter((line) => line.startsWith('| `'));
    expect(rows).toHaveLength(ENV_KEYS.length);
    for (const row of rows) {
      expect(row.split(/(?<!\\)\|/)).toHaveLength(6);
    }
  });

  it('replaces only the text between the markers', () => {
    const table = renderEnvReference(ENV_EXAMPLE);
    const page = `before\n${table.replace('PORT', 'OLD_PORT')}\nafter\n`;
    expect(replaceEnvReference(page, table)).toBe(`before\n${table}\nafter\n`);
  });
});
