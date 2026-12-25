import { BACKEND_ROOT } from '../../common/backend-root';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { CliUsageError, type CliIo } from '../cli-command';
import {
  defaultEvalOutDir,
  evalSettingsFromEnv,
  parseRagEvalArgs,
  RagEvalCommand,
} from './rag-eval.command';
import type { LiveCorpusAccess } from './rag-eval-golden';
import type { GoldenEvalResult } from '../../rag/corpus/corpus-golden-eval';
import { buildEvalReport } from '../../rag/dataset/eval-report';
import { GoldenEvalMetrics } from '../../rag/dataset/eval-report.metrics';
import {
  DEFAULT_EVAL_SETTINGS,
  type EvalSettings,
} from '../../rag/dataset/eval-dataset';

function io(): CliIo & { out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    cwd: resolve('/work'),
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  };
}

const SETTINGS: EvalSettings = { ...DEFAULT_EVAL_SETTINGS, codeRevision: 't' };

describe('RagEvalCommand', () => {
  it('evaluates the dataset directory resolved against cwd with the env settings', async () => {
    const evaluate = jest.fn(async () => ({ kind: 'eval' }));
    const command = new RagEvalCommand('eval', evaluate, () => SETTINGS);
    const out = io();

    await expect(command.run(['datasets/golden'], out)).resolves.toBe(0);

    expect(evaluate).toHaveBeenCalledWith(
      resolve('/work', 'datasets/golden'),
      SETTINGS,
    );
    expect(JSON.parse(out.out.join('\n'))).toEqual({ kind: 'eval' });
  });

  it('describes the what-if mode separately', () => {
    expect(new RagEvalCommand('what-if').describe()).toMatch(/gate policies/);
    expect(new RagEvalCommand('eval').describe()).toMatch(/labeled dataset/);
  });

  it.each([[[]], [['--dataset']], [['--dataset', 'x']], [['a', 'b']]])(
    'rejects %j as a usage error without evaluating',
    async (argv) => {
      const evaluate = jest.fn();
      const settings = jest.fn(() => SETTINGS);
      const command = new RagEvalCommand('eval', evaluate, settings);

      await expect(command.run(argv, io())).rejects.toBeInstanceOf(
        CliUsageError,
      );
      expect(evaluate).not.toHaveBeenCalled();
      expect(settings).not.toHaveBeenCalled();
    },
  );
});

describe('parseRagEvalArgs', () => {
  const cwd = resolve('/work');

  it('takes --golden with the vector retrieval and the default output', () => {
    expect(parseRagEvalArgs(['--golden'], 'eval', cwd)).toEqual({
      golden: true,
      datasetDir: null,
      retrievals: ['vector'],
      outDir: join(BACKEND_ROOT, 'reports', 'rag-eval'),
      markdown: null,
    });
  });

  it('resolves --out and --markdown against cwd', () => {
    const parsed = parseRagEvalArgs(
      [
        '--golden',
        '--retrieval',
        'vector',
        '--out',
        'tmp/eval',
        '--markdown',
        '../docs/eval/latest.md',
      ],
      'eval',
      cwd,
    );
    expect(parsed.outDir).toBe(resolve(cwd, 'tmp/eval'));
    expect(parsed.markdown).toBe(resolve(cwd, '../docs/eval/latest.md'));
  });

  it('takes one retrieval mode or a comma list of them, once each', () => {
    expect(
      parseRagEvalArgs(['--golden', '--retrieval', 'hybrid'], 'eval', cwd)
        .retrievals,
    ).toEqual(['hybrid']);
    expect(
      parseRagEvalArgs(
        ['--golden', '--retrieval', 'vector, hybrid,vector'],
        'eval',
        cwd,
      ).retrievals,
    ).toEqual(['vector', 'hybrid']);
  });

  it.each([
    [['--golden', 'dir'], /either --golden/],
    [['--retrieval', 'vector', 'dir'], /--retrieval requires --golden/],
    [['--out', 'x', 'dir'], /--out requires --golden/],
    [
      ['--golden', '--retrieval', 'keyword'],
      /--retrieval must be one of: vector, hybrid/,
    ],
    [['--golden', '--retrieval', 'vector,'], /--retrieval must be one of/],
  ])('rejects %j', (argv, message) => {
    expect(() => parseRagEvalArgs(argv, 'eval', cwd)).toThrow(message);
  });

  it('keeps --retrieval and --markdown to rag:eval', () => {
    expect(() =>
      parseRagEvalArgs(['--golden', '--markdown', 'x.md'], 'what-if', cwd),
    ).toThrow(/only available for rag:eval/);
    expect(() =>
      parseRagEvalArgs(['--golden', '--retrieval', 'vector'], 'what-if', cwd),
    ).toThrow(/only available for rag:eval/);
  });
});

describe('RagEvalCommand --golden', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'rag-eval-golden-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function goldenResult(passed: boolean): GoldenEvalResult {
    const report = buildEvalReport(
      {
        manifest: {
          datasetVersion: 'spec',
          sourceDumpHash: '',
          embeddingModel: 'model',
          embeddingRevision: 'rev',
          reviewed: true,
        },
        gate: SETTINGS.defaultGate,
        goldenCount: 0,
        verifiedCorpusCount: 0,
        reviewedGoldenCount: 0,
        embeddingCompatible: true,
        failReasons: [],
      },
      new GoldenEvalMetrics(SETTINGS.defaultGate.candidateLimit),
      SETTINGS,
      false,
    );
    return {
      report: { ...report, acceptance: { ...report.acceptance, passed } },
      details: [],
    };
  }

  function live(result: GoldenEvalResult): LiveCorpusAccess & {
    evaluateGolden: jest.Mock;
    exportDataset: jest.Mock;
  } {
    return {
      evaluateGolden: jest.fn(async () => result),
      exportDataset: jest.fn(async () => ({ rows: 3, golden: 1 })),
    };
  }

  it('evaluates the live corpus and writes the JSON, Markdown, details and the copy', async () => {
    const corpus = live(goldenResult(true));
    const command = new RagEvalCommand(
      'eval',
      jest.fn(),
      () => SETTINGS,
      corpus,
      dir,
    );
    const out = { ...io(), cwd: dir };

    await expect(
      command.run(['--golden', '--markdown', 'docs/latest.md'], out),
    ).resolves.toBe(0);

    expect(corpus.evaluateGolden).toHaveBeenCalledWith({
      retrieval: 'vector',
    });
    const outDir = defaultEvalOutDir(dir);
    const markdown = await readFile(join(outDir, 'eval-report.md'), 'utf8');
    expect(markdown).toContain('# RAG golden evaluation');
    expect(markdown).toContain('## Acceptance gate: PASS');
    expect(await readFile(join(dir, 'docs/latest.md'), 'utf8')).toBe(markdown);
    expect(
      JSON.parse(await readFile(join(outDir, 'eval-report.json'), 'utf8')),
    ).toEqual(expect.objectContaining({ goldenCount: 0 }));
    expect(JSON.parse(out.out.join(''))).toEqual(
      expect.objectContaining({ acceptance: 'PASS' }),
    );
  });

  it('compares several retrieval modes in one Markdown report', async () => {
    const corpus = live(goldenResult(true));
    const command = new RagEvalCommand(
      'eval',
      jest.fn(),
      () => SETTINGS,
      corpus,
      dir,
    );
    const out = { ...io(), cwd: dir };

    await expect(
      command.run(
        [
          '--golden',
          '--retrieval',
          'vector,hybrid',
          '--markdown',
          'docs/latest.md',
        ],
        out,
      ),
    ).resolves.toBe(0);

    expect(corpus.evaluateGolden.mock.calls).toEqual([
      [{ retrieval: 'vector' }],
      [{ retrieval: 'hybrid' }],
    ]);
    const outDir = defaultEvalOutDir(dir);
    const markdown = await readFile(join(outDir, 'eval-report.md'), 'utf8');
    expect(markdown).toContain('## Retrieval comparison');
    expect(markdown).toContain('| Metric | `vector` | `hybrid` |');
    expect(markdown).toContain('## Retrieval `vector`');
    expect(markdown).toContain('## Retrieval `hybrid`');
    expect(markdown).toContain('### Acceptance gate: PASS');
    expect(markdown).toContain('--golden --retrieval vector,hybrid');
    expect(await readFile(join(dir, 'docs/latest.md'), 'utf8')).toBe(markdown);
    for (const mode of ['vector', 'hybrid']) {
      expect(
        JSON.parse(
          await readFile(join(outDir, mode, 'eval-report.json'), 'utf8'),
        ),
      ).toEqual(expect.objectContaining({ goldenCount: 0 }));
    }
    const summary = JSON.parse(out.out.join('')) as {
      retrieval: Record<string, { acceptance: string }>;
    };
    expect(Object.keys(summary.retrieval)).toEqual(['vector', 'hybrid']);
    expect(summary.retrieval.vector?.acceptance).toBe('PASS');
    expect(summary.retrieval.hybrid?.acceptance).toBe('PASS');
  });

  it('exits 1 and says why when the acceptance gate fails', async () => {
    const corpus = live(goldenResult(false));
    const command = new RagEvalCommand(
      'eval',
      jest.fn(),
      () => SETTINGS,
      corpus,
      dir,
    );
    const out = { ...io(), cwd: dir };

    await expect(command.run(['--golden'], out)).resolves.toBe(1);

    expect(out.err.join(' ')).toMatch(/acceptance gate FAIL/);
    expect(
      await readFile(join(defaultEvalOutDir(dir), 'eval-report.md'), 'utf8'),
    ).toContain('## Acceptance gate: FAIL');
  });

  it('exports the live corpus and scores what-if variants on the export', async () => {
    const corpus = live(goldenResult(true));
    const evaluate = jest.fn(async () => ({ kind: 'what-if' }));
    const command = new RagEvalCommand(
      'what-if',
      evaluate,
      () => SETTINGS,
      corpus,
      dir,
    );
    const out = { ...io(), cwd: dir };

    await expect(command.run(['--golden'], out)).resolves.toBe(0);

    const exportDir = join(defaultEvalOutDir(dir), 'live-corpus');
    expect(corpus.exportDataset).toHaveBeenCalledWith(exportDir);
    expect(evaluate).toHaveBeenCalledWith(exportDir, SETTINGS);
    expect(JSON.parse(out.out.join(''))).toEqual({ kind: 'what-if' });
  });
});

describe('evalSettingsFromEnv', () => {
  it('uses the code defaults without any variable', () => {
    expect(evalSettingsFromEnv({})).toEqual(DEFAULT_EVAL_SETTINGS);
  });

  it('takes the gate, cache dir and revision from the environment', () => {
    const settings = evalSettingsFromEnv({
      RAG_AUTO_RESOLVE_THRESHOLD: '0.9',
      RAG_TOP_K: '7',
      AI_EMBEDDING_CACHE_DIR: '/tmp/models',
      CODE_REVISION: 'abc123',
    });
    expect(settings.defaultGate.similarityThreshold).toBe(0.9);
    expect(settings.defaultGate.topK).toBe(7);
    expect(settings.embeddingCacheDir).toBe('/tmp/models');
    expect(settings.codeRevision).toBe('abc123');
  });

  it('rejects an invalid gate value', () => {
    expect(() =>
      evalSettingsFromEnv({ RAG_AUTO_RESOLVE_THRESHOLD: '2' }),
    ).toThrow(/RAG_AUTO_RESOLVE_THRESHOLD/);
  });
});
