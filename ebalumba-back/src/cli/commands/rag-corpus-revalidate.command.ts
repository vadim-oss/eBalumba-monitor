import { mkdir, readFile, rename, writeFile } from 'fs/promises';
import { dirname, resolve } from 'path';
import { Client } from 'pg';
import { loadConfiguration } from '../../common/config/configuration';
import {
  currentRagCompatibility,
  DEFAULT_EMBEDDING_DIMENSIONS,
  EMBEDDING_PROVIDER_NAMES,
} from '../../rag/rag.constants';
import {
  CorpusAuditReader,
  type AuditSqlClient,
} from '../../rag/maintenance/corpus-revalidation.reader';
import {
  buildRevalidationArtifact,
  buildRevalidationPayload,
  summarizeRevalidation,
  verifyRevalidationArtifact,
  type ExperienceAuditRow,
  type RevalidationPayload,
} from '../../rag/maintenance/corpus-revalidation';
import { integerOption, parseCliArgs } from '../cli-args';
import { timestampedReportPath } from '../report-path';
import {
  CliExitCode,
  type CliCommand,
  type CliExitCodeValue,
  type CliIo,
} from '../cli-command';

export interface RevalidateArgs {
  output: string | null;
  batchSize: number;
  details: number;
}

/** Only these options exist: there is no apply or repair mode. */
export function parseRevalidateArgs(args: readonly string[]): RevalidateArgs {
  const { values } = parseCliArgs(args, {
    options: {
      output: { type: 'string' },
      'batch-size': { type: 'string' },
      details: { type: 'string' },
    },
  });
  return {
    output: values.output ?? null,
    batchSize: integerOption('batch-size', values['batch-size'], {
      min: 1,
      max: 5000,
      fallback: 500,
    }),
    details: integerOption('details', values.details, {
      min: 0,
      max: 1000,
      fallback: 20,
    }),
  };
}

export function defaultArtifactPath(now: Date, root?: string): string {
  return timestampedReportPath('rag-corpus-revalidate', now, root);
}

export interface RevalidateDeps {
  /** A connected read-only session; `end` closes it. */
  connect: () => Promise<AuditSqlClient & { end(): Promise<void> }>;
  /** Embedding space the running code retrieves from. */
  expected: {
    embeddingProvider: string;
    embeddingModel: string;
    embeddingDimensions: number;
  };
  /** Connection host/port, recorded only when the server reports none (Unix socket). */
  dbConfig: { host: string; port: number };
  now: () => Date;
  /** Reads the written artifact back for the self-check (specs may override). */
  readArtifact?: (path: string) => Promise<string>;
  /** Folder whose `reports/` receives the default artifact; the backend root unless set. */
  reportRoot?: string;
}

/**
 * rag:corpus:revalidate: read-only audit of the active VERIFIED corpus.
 * Writes one audit artifact; never changes the database. Exit 0 also when invalid rows are found (they
 * are the artifact's content); exit 1 on a technical failure or an artifact
 * that fails its self-check.
 */
export class RagCorpusRevalidateCommand implements CliCommand {
  constructor(
    private readonly deps: () => RevalidateDeps = productionRevalidateDeps,
  ) {}

  describe(): string {
    return 'Read-only audit of the VERIFIED corpus; writes one JSON artifact under reports/.';
  }

  usage(): string {
    return '[--output <file>] [--batch-size <1-5000>] [--details <0-1000>]';
  }

  async run(args: readonly string[], io: CliIo): Promise<CliExitCodeValue> {
    const parsed = parseRevalidateArgs(args);
    const deps = this.deps();
    const now = deps.now();
    const output = resolve(
      io.cwd,
      parsed.output ?? defaultArtifactPath(now, deps.reportRoot),
    );
    const payload = await auditPayload(parsed, deps);
    const artifact = buildRevalidationArtifact(payload, now.toISOString());
    await mkdir(dirname(output), { recursive: true });
    // `wx`: an existing artifact is never overwritten.
    await writeFile(output, `${JSON.stringify(artifact, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
    });
    const written = await (deps.readArtifact ?? readUtf8)(output);
    const problems = verifyRevalidationArtifact(JSON.parse(written) as unknown);
    if (problems.length > 0) {
      await rename(output, `${output}.invalid`);
      io.stderr(
        `rag:corpus:revalidate: the written artifact failed its self-check (${problems.join('; ')}); kept as ${output}.invalid.`,
      );
      return CliExitCode.FAILURE;
    }
    io.stdout(
      JSON.stringify(summarizeRevalidation(artifact, output, parsed.details)),
    );
    return CliExitCode.SUCCESS;
  }
}

async function auditPayload(
  args: RevalidateArgs,
  deps: RevalidateDeps,
): Promise<RevalidationPayload> {
  const expected = {
    ...currentRagCompatibility(deps.expected),
    embeddingProvider: deps.expected.embeddingProvider,
  };
  const client = await deps.connect();
  try {
    const reader = new CorpusAuditReader(client);
    try {
      // Inside the try: a session that is not read-only is rolled back too.
      await reader.begin();
      const target = await reader.identity(deps.dbConfig);
      const corpusRevision = await reader.corpusRevision();
      const rows: ExperienceAuditRow[] = [];
      for await (const batch of reader.activeVerified(args.batchSize)) {
        rows.push(...batch);
      }
      return buildRevalidationPayload({
        target,
        rows,
        corpusRevision,
        expected,
      });
    } finally {
      await reader.end();
    }
  } finally {
    await client.end();
  }
}

function readUtf8(path: string): Promise<string> {
  return readFile(path, 'utf8');
}

/** Plain `pg` session with a server-side read-only default; no Nest, no workers. */
function productionRevalidateDeps(): RevalidateDeps {
  const config = loadConfiguration();
  return {
    connect: async () => {
      const client = new Client({
        host: config.db.host,
        port: config.db.port,
        user: config.db.user,
        password: config.db.password,
        database: config.db.name,
        application_name: 'rag-corpus-revalidate',
        options: '-c default_transaction_read_only=on',
      });
      await client.connect();
      return client;
    },
    expected: {
      embeddingProvider: EMBEDDING_PROVIDER_NAMES[config.ai.embeddingProvider],
      embeddingModel: config.ai.embeddingModel,
      embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
    },
    dbConfig: { host: config.db.host, port: config.db.port },
    now: () => new Date(),
  };
}
