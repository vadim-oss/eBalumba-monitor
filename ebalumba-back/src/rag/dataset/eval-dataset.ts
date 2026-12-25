import { ConfigService } from '@nestjs/config';
import { LocalTransformersEmbeddingProvider } from '../../ai/providers/local-transformers.embedding-provider';
import { AppConfig } from '../../common/config/app-config.service';
import {
  loadConfiguration,
  type AppConfigShape,
} from '../../common/config/configuration';
import { RagDatasetQuality } from '../../common/enums';
import {
  assertEmbeddingMetadata,
  assertManifestEmbeddingMetadata,
  currentEmbeddingMetadata,
} from './embedding-metadata';
import {
  DEFAULT_EMBEDDING_CACHE_DIR,
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  DEFAULT_RAG_AUTO_IGNORE_MIN_CLASS_AGREEMENT,
  DEFAULT_RAG_AUTO_IGNORE_MIN_VERIFIED_NEIGHBORS,
  DEFAULT_RAG_MIN_SKELETON_AGREEMENT,
  DEFAULT_RAG_MIN_VERIFIED_NEIGHBORS,
  DEFAULT_RAG_TOP_K,
  DEFAULT_VECTOR_AUTO_IGNORE_THRESHOLD,
  DEFAULT_VECTOR_AUTO_RESOLVE_THRESHOLD,
  EMBEDDING_PROVIDER_NAMES,
  RAG_DATASET_SPLIT_CORPUS,
  currentRagCompatibility,
  type RagCompatibilityFilter,
} from '../rag.constants';
import { ragGateConfigFrom, type RagGateConfig } from '../rag-gate-config';
import type { EvalCorpusRecord } from './eval-query';
import { datasetText } from './dataset-value';
import {
  embeddedDatasetRows,
  readLabeledDatasetManifest,
  type EmbeddedDatasetRow,
  type LabeledDatasetManifest,
  type LabeledDatasetRow,
} from './labeled-dataset';
import {
  MessageLevelLabelError,
  messageLevelLabelViolation,
} from './message-level-label';

export type EvalManifest = LabeledDatasetManifest;

export interface EvalDataset {
  manifest: EvalManifest;
  goldenRecords: EmbeddedDatasetRow[];
  corpusRecords: EvalCorpusRecord[];
  goldenCount: number;
  verifiedCorpusCount: number;
  reviewedGoldenCount: number;
  embeddingCompatible: boolean;
  gate: RagGateConfig;
  /** Versions the evaluated retrieval accepts, as live derives them from config. */
  expectedVersions: RagCompatibilityFilter;
  failReasons: string[];
}

/**
 * Settings an evaluation takes from outside the dataset. The rag:eval CLI
 * builds them from the environment; library callers and specs get the code
 * defaults.
 */
export interface EvalSettings {
  /** Gate used when the dataset manifest pins none. */
  defaultGate: RagGateConfig;
  /** Download cache of the local embedding model. */
  embeddingCacheDir: string;
  /** Code revision recorded in the report. */
  codeRevision: string;
}

export const DEFAULT_EVAL_SETTINGS: EvalSettings = {
  defaultGate: ragGateConfigFrom({
    similarityThreshold: DEFAULT_VECTOR_AUTO_RESOLVE_THRESHOLD,
    minVerifiedNeighbors: DEFAULT_RAG_MIN_VERIFIED_NEIGHBORS,
    minSkeletonAgreement: DEFAULT_RAG_MIN_SKELETON_AGREEMENT,
    topK: DEFAULT_RAG_TOP_K,
    ignoreSimilarityThreshold: DEFAULT_VECTOR_AUTO_IGNORE_THRESHOLD,
    ignoreMinVerifiedNeighbors: DEFAULT_RAG_AUTO_IGNORE_MIN_VERIFIED_NEIGHBORS,
    ignoreMinClassAgreement: DEFAULT_RAG_AUTO_IGNORE_MIN_CLASS_AGREEMENT,
  }),
  embeddingCacheDir: DEFAULT_EMBEDDING_CACHE_DIR,
  codeRevision: 'unknown',
};

interface EvalRowScan {
  goldenRecords: EmbeddedDatasetRow[];
  corpusRecords: EvalCorpusRecord[];
  goldenCount: number;
  verifiedCorpusCount: number;
  reviewedGoldenCount: number;
}

type EmbeddingExpectation = ReturnType<typeof currentEmbeddingMetadata>;

/**
 * Golden rows, the reviewed VERIFIED corpus and the gate config of a labeled
 * dataset directory, exactly as rag:eval uses them. Reads only.
 */
export async function loadEvalDataset(
  goldenDir: string,
  command: string,
  defaultGate: RagGateConfig = DEFAULT_EVAL_SETTINGS.defaultGate,
): Promise<EvalDataset> {
  const manifest = await readLabeledDatasetManifest(goldenDir);
  // Queries are embedded with the local provider (`defaultEmbedQuery`).
  const embeddingExpected = currentEmbeddingMetadata({
    embeddingProvider: EMBEDDING_PROVIDER_NAMES.local,
    embeddingModel: manifest.embeddingModel || DEFAULT_EMBEDDING_MODEL,
    embeddingDimensions:
      manifest.embeddingDimensions || DEFAULT_EMBEDDING_DIMENSIONS,
  });
  assertManifestEmbeddingMetadata(manifest, embeddingExpected);
  const scan = await scanEvalRows(goldenDir, embeddingExpected);
  const gate = manifest.gateConfig
    ? ragGateConfigFrom(manifest.gateConfig)
    : defaultGate;
  assertMessageLevelLabels(command, [
    ...scan.goldenRecords,
    ...scan.corpusRecords.map((record) => record.payload),
  ]);
  return {
    manifest,
    goldenRecords: scan.goldenRecords,
    corpusRecords: scan.corpusRecords,
    goldenCount: scan.goldenCount,
    verifiedCorpusCount: scan.verifiedCorpusCount,
    reviewedGoldenCount: scan.reviewedGoldenCount,
    // An incompatible manifest or row throws above, before any scoring.
    embeddingCompatible: true,
    gate,
    expectedVersions: currentRagCompatibility({
      embeddingModel: embeddingExpected.embeddingModel,
      embeddingDimensions: embeddingExpected.embeddingDimensions,
    }),
    failReasons: evalFailReasons(manifest, scan),
  };
}

/**
 * Only embedded rows take part (a row without an embedding cannot be
 * retrieved or queried); only the golden rows and the verified corpus are
 * kept in memory.
 */
async function scanEvalRows(
  goldenDir: string,
  embeddingExpected: EmbeddingExpectation,
): Promise<EvalRowScan> {
  const scan: EvalRowScan = {
    goldenRecords: [],
    corpusRecords: [],
    goldenCount: 0,
    verifiedCorpusCount: 0,
    reviewedGoldenCount: 0,
  };
  for await (const row of embeddedDatasetRows(goldenDir)) {
    const golden = row.quality === RagDatasetQuality.GOLDEN_HOLDOUT;
    const verified = row.quality === RagDatasetQuality.VERIFIED;
    if (golden) {
      scan.goldenRecords.push(row);
      scan.goldenCount += 1;
      if (row.reviewed === true) {
        scan.reviewedGoldenCount += 1;
      }
    }
    if (verified && row.split === RAG_DATASET_SPLIT_CORPUS) {
      scan.verifiedCorpusCount += 1;
      scan.corpusRecords.push({
        id: row.id,
        clusterId: datasetText(row.clusterId),
        embedding: row.embedding,
        payload: row,
      });
    }
    if (golden || verified) {
      // Throws on any mismatch, embedding length included.
      assertEmbeddingMetadata(row, embeddingExpected, `row ${row.id}`);
    }
  }
  return scan;
}

function assertMessageLevelLabels(
  command: string,
  rows: LabeledDatasetRow[],
): void {
  const labelViolations: MessageLevelLabelError['violations'] = [];
  for (const row of rows) {
    const violation = messageLevelLabelViolation(row);
    if (violation) {
      labelViolations.push({ id: row.id, reason: violation });
    }
  }
  if (labelViolations.length > 0) {
    throw new MessageLevelLabelError(command, labelViolations);
  }
}

function evalFailReasons(manifest: EvalManifest, scan: EvalRowScan): string[] {
  const checks: Array<[boolean, string]> = [
    [manifest.reviewed !== true, 'not_reviewed'],
    [scan.goldenCount === 0, 'goldenCount=0'],
    [scan.verifiedCorpusCount === 0, 'verifiedCorpusCount=0'],
    [scan.reviewedGoldenCount === 0, 'no_manually_reviewed_golden'],
  ];
  return checks.filter(([failed]) => failed).map(([, reason]) => reason);
}

export function pushScore(target: number[], score: number | undefined): void {
  if (typeof score === 'number' && Number.isFinite(score)) {
    target.push(score);
  }
}

export function distribution(
  values: number[],
  gate: { similarityThreshold: number; ignoreSimilarityThreshold: number },
): {
  count: number;
  atOrAboveActionableThreshold: number;
  atOrAboveIgnoreThreshold: number;
  min: number | null;
  p10: number | null;
  p25: number | null;
  median: number | null;
  p75: number | null;
  p90: number | null;
  max: number | null;
} {
  const sorted = [...values].sort((left, right) => left - right);
  const at = (q: number): number | null => {
    if (sorted.length === 0) {
      return null;
    }
    const position = (sorted.length - 1) * q;
    const lower = Math.floor(position);
    const upper = Math.ceil(position);
    const low = sorted[lower];
    const high = sorted[upper];
    return round(low + (high - low) * (position - lower));
  };
  return {
    count: sorted.length,
    atOrAboveActionableThreshold: sorted.filter(
      (value) => value >= gate.similarityThreshold,
    ).length,
    atOrAboveIgnoreThreshold: sorted.filter(
      (value) => value >= gate.ignoreSimilarityThreshold,
    ).length,
    min: at(0),
    p10: at(0.1),
    p25: at(0.25),
    median: at(0.5),
    p75: at(0.75),
    p90: at(0.9),
    max: at(1),
  };
}

export function round(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * The local embedding provider over the code defaults with the dataset's
 * model and the given cache directory. The provider reads only `ai.*`; the
 * database settings the configuration schema requires are placeholders.
 */
export async function defaultEmbedQuery(
  model: string,
  cacheDir: string = DEFAULT_EMBEDDING_CACHE_DIR,
): Promise<(text: string) => Promise<number[]>> {
  const appConfig = new AppConfig(
    new ConfigService<AppConfigShape, true>(
      loadConfiguration({
        POSTGRES_USER: 'eval',
        POSTGRES_PASSWORD: 'eval',
        POSTGRES_DB: 'eval',
        AI_EMBEDDING_MODEL: model,
        AI_EMBEDDING_CACHE_DIR: cacheDir,
      }),
    ),
  );
  const provider = new LocalTransformersEmbeddingProvider(appConfig);
  return (text: string) => provider.embedQuery(text);
}
