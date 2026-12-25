import { appendFileSync, cpSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { Logger } from '@nestjs/common';
import { EmbeddingUnavailableError } from '../../../ai/embeddings/embedding-vector';
import type { EmbeddingProvider } from '../../../ai/interfaces/embedding.provider';
import type { AppConfig } from '../../../common/config/app-config.service';
import {
  LABELED_MESSAGES_FILE,
  type CorpusBootstrapReport,
  type CorpusBootstrapService,
} from '../../../rag/corpus/corpus-bootstrap.service';
import type { RagCorpusRevisionService } from '../../../rag/rag-corpus-revision.service';
import { resolveSeedDir } from '../seed-files';
import { seedStepResult, type SeedContext } from '../seed-step';
import { RagCorpusStep } from './rag-corpus.step';

function report(
  counts: Partial<CorpusBootstrapReport> = {},
): CorpusBootstrapReport {
  return {
    datasetVersion: 'arcadia-labeled-messages',
    rows: 141,
    train: 109,
    golden: 32,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    retracted: 0,
    promoted: 0,
    demoted: 0,
    corpusRevision: 2,
    integrityWarnings: {},
    ...counts,
  };
}

/** The step over an in-memory corpus state and a scripted bootstrap. */
function harness(
  options: {
    enabled?: boolean;
    embedDocument?: () => Promise<number[]>;
  } = {},
) {
  let storedHash: string | null = null;
  let storedRows = 0;
  const bootstrap = jest.fn(() => {
    const first = storedRows === 0;
    storedRows = 141;
    return Promise.resolve(
      first
        ? report({ inserted: 141 })
        : report({ unchanged: 140, updated: 1 }),
    );
  });
  const corpus = {
    bootstrap,
    storedRowCount: jest.fn(() => Promise.resolve(storedRows)),
  };
  const corpusState = {
    bootstrapInputsHash: jest.fn(() => Promise.resolve(storedHash)),
    recordBootstrap: jest.fn((hash: string) => {
      storedHash = hash;
      return Promise.resolve();
    }),
  };
  const embedDocument = jest.fn(
    options.embedDocument ?? (() => Promise.resolve([0.1, 0.2])),
  );
  const embeddings: EmbeddingProvider = {
    name: 'local-transformers',
    embedDocument,
    embedDocumentBatch: () => Promise.resolve([]),
    embedQuery: () => Promise.resolve([]),
  };
  const appConfig = {
    rag: { corpusBootstrapOnBoot: () => options.enabled ?? true },
    ai: {
      embeddingProviderName: () => 'local-transformers',
      embeddingModel: () => 'Xenova/multilingual-e5-small',
      embeddingDimensions: () => 384,
    },
  } as unknown as AppConfig;
  const step = new RagCorpusStep(
    corpus as unknown as CorpusBootstrapService,
    corpusState as unknown as RagCorpusRevisionService,
    embeddings,
    appConfig,
  );
  return { step, bootstrap, corpusState, embedDocument };
}

describe('RagCorpusStep', () => {
  let seedDir: string;
  let context: SeedContext;
  let warn: jest.SpyInstance;

  beforeEach(() => {
    seedDir = mkdtempSync(join(tmpdir(), 'rag-corpus-step-'));
    cpSync(resolveSeedDir(), seedDir, { recursive: true });
    context = { seedDir, displayDir: './seeds' };
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    warn.mockRestore();
    rmSync(seedDir, { recursive: true, force: true });
  });

  it('stores the labeled file on a fresh database and records its inputs hash', async () => {
    const { step, bootstrap, corpusState } = harness();

    await expect(step.run(context)).resolves.toEqual(
      seedStepResult({ inserted: 141 }),
    );

    expect(bootstrap).toHaveBeenCalledWith({
      file: join(seedDir, LABELED_MESSAGES_FILE),
      datasetVersion: 'arcadia-labeled-messages',
    });
    expect(corpusState.recordBootstrap).toHaveBeenCalledWith(
      expect.stringMatching(/^[0-9a-f]{64}$/),
    );
  });

  it('is a no-op on unchanged inputs: no bootstrap, no embedding, rows reported unchanged', async () => {
    const { step, bootstrap, embedDocument } = harness();
    await step.run(context);
    bootstrap.mockClear();
    embedDocument.mockClear();

    await expect(step.run(context)).resolves.toEqual(
      seedStepResult({ unchanged: 141 }),
    );

    expect(bootstrap).not.toHaveBeenCalled();
    expect(embedDocument).not.toHaveBeenCalled();
  });

  it.each([
    ['the labeled file', LABELED_MESSAGES_FILE],
    ['a seed catalogue', 'location-aliases.json'],
  ])('re-runs the bootstrap when %s changes', async (_label, file) => {
    const { step, bootstrap, corpusState } = harness();
    await step.run(context);
    const firstHash = corpusState.recordBootstrap.mock.calls[0][0];
    appendFileSync(join(seedDir, file), '\n');

    await expect(step.run(context)).resolves.toEqual(
      seedStepResult({ unchanged: 140, updated: 1 }),
    );

    expect(bootstrap).toHaveBeenCalledTimes(2);
    expect(corpusState.recordBootstrap.mock.calls[1][0]).not.toBe(firstHash);
  });

  it('is skipped entirely when RAG_CORPUS_BOOTSTRAP_ON_BOOT is off', async () => {
    const { step, bootstrap, corpusState, embedDocument } = harness({
      enabled: false,
    });

    await expect(step.run(context)).resolves.toEqual(seedStepResult());

    expect(corpusState.bootstrapInputsHash).not.toHaveBeenCalled();
    expect(embedDocument).not.toHaveBeenCalled();
    expect(bootstrap).not.toHaveBeenCalled();
  });

  it('has nothing to seed when the seed directory has no labeled file', async () => {
    rmSync(join(seedDir, LABELED_MESSAGES_FILE));
    const { step, bootstrap } = harness();

    await expect(step.run(context)).resolves.toEqual(seedStepResult());
    expect(bootstrap).not.toHaveBeenCalled();
  });

  it('logs one warning and continues when embeddings are unavailable; the next boot retries', async () => {
    const { step, bootstrap, corpusState } = harness({
      embedDocument: () =>
        Promise.reject(new EmbeddingUnavailableError('model download failed')),
    });

    await expect(step.run(context)).resolves.toEqual(seedStepResult());

    expect(bootstrap).not.toHaveBeenCalled();
    expect(corpusState.recordBootstrap).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    const [line] = warn.mock.calls[0] as [string];
    expect(JSON.parse(line)).toMatchObject({
      event: 'rag_corpus_bootstrap_skipped',
      reason: 'embeddings_unavailable',
      error: 'model download failed',
    });
  });

  it('lets any other embedding failure abort startup', async () => {
    const { step } = harness({
      embedDocument: () => Promise.reject(new TypeError('bug')),
    });

    await expect(step.run(context)).rejects.toThrow('bug');
    expect(warn).not.toHaveBeenCalled();
  });
});
