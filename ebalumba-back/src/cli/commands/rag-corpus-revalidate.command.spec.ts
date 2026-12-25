import { existsSync } from 'fs';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import {
  defaultArtifactPath,
  parseRevalidateArgs,
  RagCorpusRevalidateCommand,
  type RevalidateDeps,
} from './rag-corpus-revalidate.command';
import { CliUsageError, type CliIo } from '../cli-command';
import { runCli } from '../cli-dispatcher';
import { verifyRevalidationArtifact } from '../../rag/maintenance/corpus-revalidation';
import {
  corruptedIntegrityRepresentation,
  currentHitVersions,
  validIntegrityRepresentation,
} from '../../rag/dataset/fixtures/integrity-rows';
import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
} from '../../rag/rag.constants';

const NOW = new Date('2026-09-28T08:09:10.123Z');

function dbRow(id: string, representation: Record<string, unknown>) {
  const versions = currentHitVersions();
  return {
    id,
    updated_at: '2026-09-27 10:00:00.123456+00',
    quality_status: 'VERIFIED',
    retracted_at: null,
    resolved_claims: representation.resolvedClaims,
    claim_skeleton: representation.claimSkeleton,
    location_placeholders: representation.locationPlaceholders,
    message_decision: 'ACTIONABLE',
    message_class: 'THREAT',
    embedding_model: versions.embeddingModel,
    embedding_dimensions: versions.embeddingDimensions,
    embedding_version: versions.embeddingVersion,
    canonicalizer_version: versions.canonicalizerVersion,
    context_representation_version: versions.contextRepresentationVersion,
    skeleton_version: versions.skeletonVersion,
    schema_version: versions.schemaVersion,
    embedding_provider: 'gemini',
    processing_path: 'DETERMINISTIC',
    pipeline_version: '6',
    run_id: `run-${id}`,
    raw_message_id: `raw-${id}`,
    source_id: 'source-a',
    original_external_message_id: null,
    source_emoji_signature: null,

    dataset_version: null,
    source_dump_hash: null,
    dataset_row_id: null,
    dataset_split: null,
    source_namespace: null,
    original_source_id: null,
    embedding_present: true,
    run_present: true,
    run_current: true,
    raw_present: true,
    raw_status: 'PROCESSED',
  };
}

/** A stub read-only session answering the audit's statements. */
function stubClient(
  options: { readOnly?: 'on' | 'off'; rows?: unknown[] } = {},
) {
  const statements: string[] = [];
  let served = false;
  const client = {
    statements,
    end: jest.fn(async () => undefined),
    query: jest.fn(async (sql: string) => {
      statements.push(sql.trim().split(/\s+/).slice(0, 2).join(' '));
      if (sql.startsWith('SHOW transaction_read_only')) {
        return { rows: [{ transaction_read_only: options.readOnly ?? 'on' }] };
      }
      if (sql.includes('current_database()')) {
        return {
          rows: [
            {
              database: 'ebalumba',
              database_oid: '16384',
              schema: 'public',
              server_version_num: '160004',
              server_addr: '127.0.0.1',
              server_port: 5432,
              can_read_control: false,
            },
          ],
        };
      }
      if (sql.includes('FROM rag_corpus_state')) {
        return { rows: [{ revision: 47 }] };
      }
      if (sql.includes('FROM rag_experiences e')) {
        if (served) {
          return { rows: [] };
        }
        served = true;
        return {
          rows: options.rows ?? [
            dbRow(
              '00000000-0000-4000-8000-000000000001',
              validIntegrityRepresentation(),
            ),
            dbRow(
              '00000000-0000-4000-8000-000000000002',
              corruptedIntegrityRepresentation(),
            ),
          ],
        };
      }
      return { rows: [] };
    }),
  };
  return client;
}

/** Scratch folder of the running spec; its `reports/` takes the default artifact. */
let scratchRoot = '';

function deps(client: ReturnType<typeof stubClient>): RevalidateDeps {
  return {
    connect: jest.fn(async () => client as never),
    expected: {
      embeddingProvider: 'local-transformers',
      embeddingModel: DEFAULT_EMBEDDING_MODEL,
      embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
    },
    dbConfig: { host: '127.0.0.1', port: 5433 },
    now: () => NOW,
    reportRoot: scratchRoot,
  };
}

function cliIo(cwd: string, out: string[], err: string[]): CliIo {
  return {
    cwd,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  };
}

/** Runs the command through the dispatcher, as `npm run cli` does. */
function runRevalidate(
  argv: string[],
  d: RevalidateDeps,
  io: CliIo,
): Promise<number> {
  return runCli(
    ['rag:corpus:revalidate', ...argv],
    { 'rag:corpus:revalidate': new RagCorpusRevalidateCommand(() => d) },
    io,
  );
}

describe('rag:corpus:revalidate CLI', () => {
  let cwd: string;
  const out: string[] = [];
  const err: string[] = [];

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'rag-revalidate-cli-'));
    scratchRoot = cwd;
    out.length = 0;
    err.length = 0;
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await rm(cwd, { recursive: true, force: true });
  });

  it('parses the documented arguments with safe defaults', () => {
    expect(parseRevalidateArgs([])).toEqual({
      output: null,
      batchSize: 500,
      details: 20,
    });
    expect(
      parseRevalidateArgs([
        '--output',
        'a.json',
        '--batch-size',
        '10',
        '--details',
        '3',
      ]),
    ).toEqual({ output: 'a.json', batchSize: 10, details: 3 });
    expect(defaultArtifactPath(NOW, '/w')).toBe(
      join('/w', 'reports', 'rag-corpus-revalidate-20260928T080910Z.json'),
    );
  });

  it.each([
    [['--repair']],
    [['--whatever']],
    [['--batch-size', '0']],
    [['--batch-size', '5001']],
    [['--details', 'many']],
    [['--output']],
  ])(
    'refuses %p as a usage error (exit 2) without connecting',
    async (argv) => {
      expect(() => parseRevalidateArgs(argv)).toThrow(CliUsageError);
      const client = stubClient();
      const d = deps(client);

      expect(await runRevalidate(argv, d, cliIo(cwd, out, err))).toBe(2);
      expect(err.join('\n')).toMatch(
        /Usage: npm run cli -- rag:corpus:revalidate/,
      );
      expect(d.connect).not.toHaveBeenCalled();
    },
  );

  it('writes a verified artifact and exits 0 even when invalid rows are found', async () => {
    const client = stubClient();

    const code = await runRevalidate([], deps(client), cliIo(cwd, out, err));

    expect(code).toBe(0);
    const path = defaultArtifactPath(NOW, cwd);
    const artifact = JSON.parse(await readFile(path, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(verifyRevalidationArtifact(artifact)).toEqual([]);
    expect(artifact.formatVersion).toBe(4);
    expect((artifact.payload as Record<string, unknown>).target).toEqual({
      database: 'ebalumba',
      databaseOid: '16384',
      schema: 'public',
      serverVersionNum: '160004',
      systemIdentifier: null,
      host: '127.0.0.1',
      port: 5432,
      hostSource: 'server',
    });
    const summary = JSON.parse(out[0] ?? '{}') as Record<string, unknown>;
    expect(summary).toMatchObject({
      status: 'ok',
      artifactPath: path,
      corpusRevision: 47,
      counts: { scanned: 2, structurallyInvalid: 1 },
      invalidRows: { count: 1 },
    });
    expect(summary.payloadSha256).toBe(artifact.payloadSha256);
    // Only reads: the audit session issued BEGIN, SHOW, SELECT and ROLLBACK.
    expect(
      new Set(client.statements.map((item) => item.split(' ')[0])),
    ).toEqual(new Set(['BEGIN', 'SHOW', 'SELECT', 'ROLLBACK']));
    expect(client.end).toHaveBeenCalled();
  });

  it('refuses a session that is not read-only and rolls back', async () => {
    const client = stubClient({ readOnly: 'off' });

    expect(await runRevalidate([], deps(client), cliIo(cwd, out, err))).toBe(1);
    expect(err.join('\n')).toMatch(/not read-only/);
    expect(client.statements).toContain('ROLLBACK');
    expect(existsSync(defaultArtifactPath(NOW, cwd))).toBe(false);
  });

  it('returns 1 on a connection failure without printing connection settings', async () => {
    const d = deps(stubClient());
    d.connect = jest.fn(async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:5433');
    });

    expect(await runRevalidate([], d, cliIo(cwd, out, err))).toBe(1);
    expect(err.join('\n')).toMatch(
      /^rag:corpus:revalidate failed: connect ECONNREFUSED/,
    );
    expect(out).toEqual([]);
    expect(err.join('\n')).not.toMatch(/password|POSTGRES_/i);
  });

  it('never overwrites an existing artifact', async () => {
    const path = join(cwd, 'existing.json');
    await writeFile(path, 'previous', 'utf8');

    expect(
      await runRevalidate(
        ['--output', path],
        deps(stubClient()),
        cliIo(cwd, out, err),
      ),
    ).toBe(1);
    expect(await readFile(path, 'utf8')).toBe('previous');
  });

  it('marks an artifact that fails its self-check as unusable and exits 1', async () => {
    const path = join(cwd, 'audit.json');
    await mkdir(cwd, { recursive: true });
    const d = deps(stubClient());
    d.readArtifact = async () => '{"format":"broken"}';

    expect(
      await runRevalidate(['--output', path], d, cliIo(cwd, out, err)),
    ).toBe(1);
    expect(existsSync(path)).toBe(false);
    expect(existsSync(`${path}.invalid`)).toBe(true);
    expect(out).toEqual([]);
  });
});
