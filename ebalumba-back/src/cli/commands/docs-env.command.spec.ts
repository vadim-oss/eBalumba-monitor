import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  ENV_REFERENCE_END,
  ENV_REFERENCE_START,
} from '../../common/config/env-reference';
import type { CliIo } from '../cli-command';
import {
  DEFAULT_OPERATIONS_DOC_PATH,
  DocsEnvCommand,
  operationsDocWithEnvReference,
} from './docs-env.command';

const STALE_PAGE = [
  '# Operations',
  '',
  ENV_REFERENCE_START,
  '| stale |',
  ENV_REFERENCE_END,
  '',
  'Hand-written text after the table.',
  '',
].join('\n');

describe('DocsEnvCommand', () => {
  let dir: string;
  let stderr: jest.Mock;
  let io: CliIo;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'docs-env-'));
    stderr = jest.fn();
    io = { cwd: dir, stdout: jest.fn(), stderr };
    await writeFile(join(dir, 'operations.md'), STALE_PAGE, 'utf8');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('rewrites only the marked table and keeps the hand-written text', async () => {
    const code = await new DocsEnvCommand().run(['--out', 'operations.md'], io);

    expect(code).toBe(0);
    const page = await readFile(join(dir, 'operations.md'), 'utf8');
    expect(page).not.toContain('| stale |');
    expect(page.startsWith('# Operations\n\n')).toBe(true);
    expect(page).toContain('Hand-written text after the table.');
    expect(page).toContain('| `PORT` | integer > 0 | `4100` |');
    expect(page).toContain('| `POSTGRES_USER` | string | **required** |');
    expect(page).toContain('| `AI_ENABLED` | boolean | `false` |');
    expect(page).toContain(
      '| `RAG_RETRIEVAL_MODE` | vector \\| hybrid | `vector` |',
    );
  });

  it('--check exits 1 on a stale table and writes nothing', async () => {
    const code = await new DocsEnvCommand().run(
      ['--out', 'operations.md', '--check'],
      io,
    );

    expect(code).toBe(1);
    expect(stderr).toHaveBeenCalledWith(
      expect.stringContaining('npm run docs:env'),
    );
    expect(await readFile(join(dir, 'operations.md'), 'utf8')).toBe(STALE_PAGE);
  });

  it('refuses a page without the markers', async () => {
    await writeFile(join(dir, 'operations.md'), '# Operations\n', 'utf8');

    await expect(
      new DocsEnvCommand().run(['--out', 'operations.md'], io),
    ).rejects.toThrow('env reference markers not found');
  });

  it('keeps the committed docs/operations.md in sync with the env schema', async () => {
    const committed = await readFile(DEFAULT_OPERATIONS_DOC_PATH, 'utf8');

    expect(committed).toBe(await operationsDocWithEnvReference(committed));
  });
});
