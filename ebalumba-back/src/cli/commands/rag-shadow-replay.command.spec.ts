import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { MessageDecision, RagShadowGateDecision } from '../../common/enums';
import type { ShadowComputation } from '../../rag/rag-shadow-evaluation.service';
import { CliUsageError, type CliIo } from '../cli-command';
import {
  defaultReplayPath,
  parseReplayArgs,
  RagShadowReplayCommand,
  type ReplayRow,
  type ShadowReplayRuntime,
} from './rag-shadow-replay.command';

const NOW = new Date('2026-10-07T10:11:12.345Z');

const ACCEPTED = {
  run: { messageDecision: MessageDecision.ACTIONABLE },
  experience: null,
  locationPlaceholders: {},
  referenceClaims: [],
  resolved: {
    decision: RagShadowGateDecision.ACCEPTED_ACTIONABLE,
    claims: [],
    reasons: [],
  },
  comparison: { exactMatch: true, mismatchReasons: [] },
} as unknown as ShadowComputation;

function row(id: string): ReplayRow {
  return {
    runId: `run-${id}`,
    id,
    canonicalText: `text ${id}`,
    contextRepresentation: null,
    contextRepresentationVersion: null,
  };
}

function runtime(rows: ReplayRow[]): jest.Mocked<ShadowReplayRuntime> {
  return {
    currentRevision: jest.fn(async () => 3),
    capturedRows: jest.fn(async (_limit: number | null) => rows),
    computeForRun: jest.fn(async (input) => {
      if (input.understandingRunId === 'run-broken') {
        throw new Error('embedding failed');
      }
      return ACCEPTED;
    }),
    reportSettings: jest.fn(() => ({
      gateConfig: { topK: 5 },
      embeddingModel: 'test-model',
    })),
  };
}

describe('parseReplayArgs', () => {
  it('parses the documented flags with defaults', () => {
    expect(parseReplayArgs([])).toEqual({
      limit: null,
      output: null,
      details: 50,
    });
    expect(
      parseReplayArgs([
        '--limit',
        '100',
        '--details',
        '5',
        '--output',
        'r.json',
      ]),
    ).toEqual({ limit: 100, output: 'r.json', details: 5 });
  });

  it.each([
    [['--apply']],
    [['--limit', '0']],
    [['--limit']],
    [['--details', '1001']],
    [['extra']],
  ])('rejects %j', (argv) => {
    expect(() => parseReplayArgs(argv)).toThrow(CliUsageError);
  });
});

describe('RagShadowReplayCommand', () => {
  let cwd: string;
  let out: string[];
  let err: string[];
  let io: CliIo;

  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'rag-shadow-replay-cli-'));
    out = [];
    err = [];
    io = {
      cwd,
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
    };
  });

  afterEach(async () => {
    await rm(cwd, { recursive: true, force: true });
  });

  it('replays the captured rows and writes the report', async () => {
    const rt = runtime([row('a'), row('broken')]);
    const command = new RagShadowReplayCommand(
      (work) => work(rt),
      () => NOW,
      cwd,
    );

    await expect(command.run(['--limit', '2'], io)).resolves.toBe(0);

    expect(rt.capturedRows).toHaveBeenCalledWith(2);
    expect(rt.computeForRun).toHaveBeenCalledWith({
      understandingRunId: 'run-a',
      experienceId: 'a',
      canonicalText: 'text a',
      queryContextRepresentation: 'text a',
      queryContextRepresentationVersion: null,
    });
    const path = defaultReplayPath(NOW, cwd);
    const report = JSON.parse(await readFile(path, 'utf8')) as Record<
      string,
      unknown
    >;
    expect(report).toMatchObject({
      kind: 'rag-shadow-replay',
      generatedAt: NOW.toISOString(),
      corpusRevision: 3,
      corpusRevisionAfter: 3,
      gateConfig: { topK: 5 },
      embeddingModel: 'test-model',
      limit: 2,
      summary: { replayed: 1, failed: 1, acceptedActionable: 1 },
      failures: [{ understandingRunId: 'run-broken' }],
    });
    expect(JSON.parse(out.join('\n'))).toMatchObject({
      output: path,
      corpusRevision: 3,
    });
  });

  it('does not open the runtime on a usage error', async () => {
    const scope = jest.fn();
    const command = new RagShadowReplayCommand(scope, () => NOW);

    await expect(command.run(['--apply'], io)).rejects.toBeInstanceOf(
      CliUsageError,
    );
    expect(scope).not.toHaveBeenCalled();
  });

  it('never overwrites an existing report', async () => {
    const path = join(cwd, 'existing.json');
    await writeFile(path, 'previous', 'utf8');
    const rt = runtime([]);
    const command = new RagShadowReplayCommand(
      (work) => work(rt),
      () => NOW,
      cwd,
    );

    await expect(command.run(['--output', path], io)).rejects.toThrow(/EEXIST/);
    expect(await readFile(path, 'utf8')).toBe('previous');
  });
});
