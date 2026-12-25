import { mkdir, writeFile } from 'fs/promises';
import { dirname, resolve } from 'path';
import { DataSource, IsNull, Repository } from 'typeorm';
import { AppConfig } from '../../common/config/app-config.service';
import { serializeError } from '../../common/logging/error-serialize';
import { ShadowReplayAccumulator } from '../../rag/maintenance/shadow-replay';
import { RagCorpusRevisionService } from '../../rag/rag-corpus-revision.service';
import { ragGateConfigFromApp } from '../../rag/rag-gate-config';
import {
  RagShadowEvaluationService,
  type ShadowComputation,
  type ShadowEvaluationInput,
} from '../../rag/rag-shadow-evaluation.service';
import { RAG_EVALUATOR_VERSION } from '../../rag/rag.constants';
import { RagExperience } from '../../rag/entities/rag-experience.entity';
import { withCliAppContext } from '../cli-app-context';
import { timestampedReportPath } from '../report-path';
import { integerOption, parseCliArgs } from '../cli-args';
import {
  CliExitCode,
  type CliCommand,
  type CliExitCodeValue,
  type CliIo,
} from '../cli-command';
import { RagShadowReplayCliModule } from './rag-shadow-replay-cli.module';

export interface ReplayArgs {
  limit: number | null;
  output: string | null;
  details: number;
}

export function parseReplayArgs(args: readonly string[]): ReplayArgs {
  const { values } = parseCliArgs(args, {
    options: {
      limit: { type: 'string' },
      output: { type: 'string' },
      details: { type: 'string' },
    },
  });
  return {
    limit: integerOption('limit', values.limit, {
      min: 1,
      max: 10_000_000,
      fallback: null,
    }),
    output: values.output ?? null,
    details: integerOption('details', values.details, {
      min: 0,
      max: 1000,
      fallback: 50,
    }),
  };
}

export function defaultReplayPath(now: Date, root?: string): string {
  return timestampedReportPath('rag-shadow-replay', now, root);
}

export interface ReplayRow {
  runId: string;
  id: string;
  canonicalText: string;
  contextRepresentation: string | null;
  contextRepresentationVersion: string | null;
}

/** What the replay needs from the backend (a Nest context in production). */
export interface ShadowReplayRuntime {
  currentRevision: () => Promise<number>;
  /** Captured, non-retracted experiences, newest first. */
  capturedRows: (limit: number | null) => Promise<ReplayRow[]>;
  computeForRun: (input: ShadowEvaluationInput) => Promise<ShadowComputation>;
  reportSettings: () => { gateConfig: unknown; embeddingModel: string };
}

export type ShadowReplayRuntimeScope = <T>(
  work: (runtime: ShadowReplayRuntime) => Promise<T>,
) => Promise<T>;

const PROGRESS_EVERY = 500;

/**
 * rag:shadow:replay: re-runs every captured message (or the newest --limit)
 * through live Local RAG against the current DB corpus and writes a report.
 * Read-only: no shadow rows, no corpus changes.
 */
export class RagShadowReplayCommand implements CliCommand {
  constructor(
    private readonly scope: ShadowReplayRuntimeScope = nestReplayRuntime,
    private readonly now: () => Date = () => new Date(),
    /** Folder whose `reports/` receives the default report; the backend root unless set. */
    private readonly reportRoot?: string,
  ) {}

  describe(): string {
    return 'Re-run captured messages through live Local RAG against the current corpus; writes a JSON report under reports/.';
  }

  usage(): string {
    return '[--limit <n>] [--output <file>] [--details <0-1000>]';
  }

  async run(args: readonly string[], io: CliIo): Promise<CliExitCodeValue> {
    const parsed = parseReplayArgs(args);
    const now = this.now();
    const output = resolve(
      io.cwd,
      parsed.output ?? defaultReplayPath(now, this.reportRoot),
    );
    const report = await this.scope((runtime) =>
      replay(runtime, parsed, now, io),
    );
    await mkdir(dirname(output), { recursive: true });
    // `wx`: an existing report is never overwritten.
    await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
    });
    io.stdout(
      JSON.stringify(
        {
          output,
          corpusRevision: report.corpusRevision,
          summary: report.summary,
        },
        null,
        2,
      ),
    );
    return CliExitCode.SUCCESS;
  }
}

async function replay(
  runtime: ShadowReplayRuntime,
  args: ReplayArgs,
  now: Date,
  io: CliIo,
) {
  const corpusRevision = await runtime.currentRevision();
  const rows = await runtime.capturedRows(args.limit);
  const accumulator = new ShadowReplayAccumulator(args.details);
  const startedAt = Date.now();
  const failures: Array<{ understandingRunId: string; error: unknown }> = [];
  for (const [index, row] of rows.entries()) {
    try {
      const computation = await runtime.computeForRun({
        understandingRunId: row.runId,
        experienceId: row.id,
        canonicalText: row.canonicalText,
        queryContextRepresentation:
          row.contextRepresentation || row.canonicalText,
        queryContextRepresentationVersion: row.contextRepresentationVersion,
      });
      accumulator.add({ understandingRunId: row.runId, computation });
    } catch (error) {
      accumulator.addFailure();
      if (failures.length < args.details) {
        failures.push({
          understandingRunId: row.runId,
          error: serializeError(error),
        });
      }
    }
    if ((index + 1) % PROGRESS_EVERY === 0) {
      io.stderr(
        `rag:shadow:replay ${index + 1}/${rows.length} (${Math.round((Date.now() - startedAt) / 1000)}s)`,
      );
    }
  }
  const { summary, details } = accumulator.result();
  return {
    kind: 'rag-shadow-replay',
    generatedAt: now.toISOString(),
    durationMs: Date.now() - startedAt,
    corpusRevision,
    // Differs from corpusRevision when the corpus changed during the replay.
    corpusRevisionAfter: await runtime.currentRevision(),
    evaluatorVersion: RAG_EVALUATOR_VERSION,
    ...runtime.reportSettings(),
    limit: args.limit,
    summary,
    details,
    failures,
  };
}

/** The live (not retracted) captured experiences, newest first. */
async function capturedRows(
  experiences: Repository<RagExperience>,
  limit: number | null,
): Promise<ReplayRow[]> {
  const rows = await experiences.find({
    select: {
      id: true,
      messageUnderstandingRunId: true,
      canonicalText: true,
      contextRepresentation: true,
      contextRepresentationVersion: true,
    },
    where: { retractedAt: IsNull() },
    order: { createdAt: 'DESC', id: 'DESC' },
    ...(limit === null ? {} : { take: limit }),
  });
  return rows.map((row) => ({
    runId: row.messageUnderstandingRunId,
    id: row.id,
    canonicalText: row.canonicalText,
    contextRepresentation: row.contextRepresentation,
    contextRepresentationVersion: row.contextRepresentationVersion,
  }));
}

const nestReplayRuntime: ShadowReplayRuntimeScope = (work) =>
  withCliAppContext(RagShadowReplayCliModule, (app) => {
    const experiences = app.get(DataSource).getRepository(RagExperience);
    const shadow = app.get(RagShadowEvaluationService);
    const corpus = app.get(RagCorpusRevisionService);
    const appConfig = app.get(AppConfig);
    return work({
      currentRevision: () => corpus.currentRevision(),
      capturedRows: (limit) => capturedRows(experiences, limit),
      computeForRun: (input) => shadow.computeForRun(input),
      reportSettings: () => ({
        gateConfig: ragGateConfigFromApp(appConfig),
        embeddingModel: appConfig.ai.embeddingModel(),
      }),
    });
  });
