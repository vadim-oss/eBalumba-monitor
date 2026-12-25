import { resolve } from 'path';
import { resolveSeedDir } from '../../database/seed/seed-files';
import {
  CorpusValidationError,
  DEFAULT_CORPUS_DATASET_VERSION,
  LABELED_MESSAGES_FILE,
  type CorpusBootstrapReport,
} from '../../rag/corpus/corpus-bootstrap.service';
import { CliUsageError, type CliIo } from '../cli-command';
import {
  RagCorpusBootstrapCommand,
  corpusBootstrapFile,
  parseCorpusBootstrapArgs,
} from './rag-corpus-bootstrap.command';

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

const REPORT: CorpusBootstrapReport = {
  datasetVersion: DEFAULT_CORPUS_DATASET_VERSION,
  rows: 3,
  train: 2,
  golden: 1,
  inserted: 0,
  updated: 0,
  unchanged: 3,
  retracted: 0,
  promoted: 0,
  demoted: 0,
  corpusRevision: 4,
  integrityWarnings: {},
};

describe('parseCorpusBootstrapArgs', () => {
  it('defaults to the configured seed file and dataset version', () => {
    expect(parseCorpusBootstrapArgs([], resolve('/work'))).toEqual({
      file: null,
      datasetVersion: DEFAULT_CORPUS_DATASET_VERSION,
    });
  });
});

describe('corpusBootstrapFile', () => {
  it('reads the labeled messages of the configured SEED_DIR', () => {
    const custom = resolve('/data/custom-seeds');
    expect(
      corpusBootstrapFile({ file: null, datasetVersion: 'v1' }, custom),
    ).toBe(resolve(custom, LABELED_MESSAGES_FILE));
    expect(
      corpusBootstrapFile({ file: null, datasetVersion: 'v1' }, './seeds'),
    ).toBe(resolve(resolveSeedDir('./seeds'), LABELED_MESSAGES_FILE));
  });

  it('keeps an explicit --file', () => {
    expect(
      corpusBootstrapFile(
        { file: resolve('/work/x.jsonl'), datasetVersion: 'v1' },
        './seeds',
      ),
    ).toBe(resolve('/work/x.jsonl'));
  });

  it('resolves --file against cwd and takes --dataset-version', () => {
    expect(
      parseCorpusBootstrapArgs(
        [
          '--file',
          'seeds/rag/labeled-messages.jsonl',
          '--dataset-version',
          'v2',
        ],
        resolve('/work'),
      ),
    ).toEqual({
      file: resolve('/work', 'seeds/rag/labeled-messages.jsonl'),
      datasetVersion: 'v2',
    });
  });

  it.each([
    [['--file']],
    [['--dataset-version', 'Bad Name']],
    [['extra']],
    [['--apply']],
  ])('rejects %j as a usage error', (argv) => {
    expect(() => parseCorpusBootstrapArgs(argv, resolve('/work'))).toThrow(
      CliUsageError,
    );
  });
});

describe('RagCorpusBootstrapCommand', () => {
  it('runs the bootstrap and prints its report', async () => {
    const runner = jest.fn(async () => REPORT);
    const out = io();

    await expect(
      new RagCorpusBootstrapCommand(runner).run(['--file', 'x.jsonl'], out),
    ).resolves.toBe(0);

    expect(runner).toHaveBeenCalledWith({
      file: resolve('/work', 'x.jsonl'),
      datasetVersion: DEFAULT_CORPUS_DATASET_VERSION,
    });
    expect(JSON.parse(out.out.join('\n'))).toEqual(REPORT);
  });

  it('lists every problem of a refused file and exits 1', async () => {
    const runner = jest.fn(async () => {
      throw new CorpusValidationError([
        { line: 3, id: 'bad-row', reason: 'unknown_region: NOWHERE' },
        { line: null, id: null, reason: 'cluster_on_both_sides: c1' },
      ]);
    });
    const out = io();

    await expect(
      new RagCorpusBootstrapCommand(runner).run([], out),
    ).resolves.toBe(1);

    expect(out.out).toEqual([]);
    expect(out.err[0]).toMatch(/2 problem\(s\), nothing was written/);
    expect(out.err.slice(1)).toEqual([
      '  line 3 bad-row: unknown_region: NOWHERE',
      '  - : cluster_on_both_sides: c1',
    ]);
  });

  it('lets any other failure reach the dispatcher', async () => {
    const runner = jest.fn(async () => {
      throw new Error('connect ECONNREFUSED');
    });

    await expect(
      new RagCorpusBootstrapCommand(runner).run([], io()),
    ).rejects.toThrow('ECONNREFUSED');
  });

  it('never needs the runner for a usage error', async () => {
    const runner = jest.fn();

    await expect(
      new RagCorpusBootstrapCommand(runner).run(['--nope'], io()),
    ).rejects.toBeInstanceOf(CliUsageError);
    expect(runner).not.toHaveBeenCalled();
  });
});
