import { copyFile, readFile, writeFile } from 'fs/promises';
import { join } from 'path';
import { DEFAULT_EMBEDDING_DIMENSIONS } from '../../rag.constants';
import {
  LABELED_DATASET_MANIFEST,
  LABELED_DATASET_ROWS,
} from '../labeled-dataset';

export const E2E_IDS = {
  c1: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0001',
  c2: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0002',
  c3: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0003',
  golden: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0004',
  country: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0005',
  state: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0006',
  settlement: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0007',
  parent: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0008',
  child: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0009',
  ambigParent: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa000a',
  ambigChild: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa000b',
};

const SOURCE_DIR = join(__dirname, 'e2e-verified-dataset');

/**
 * Deterministic stand-in for the embedding model: one axis per message
 * family, so neighbours of the same family have cosine 1 and others 0. The
 * stored fixture embeddings are this function applied to each row's
 * canonical text.
 */
export function e2eStubEmbedding(text: string): number[] {
  const vector = new Array<number>(DEFAULT_EMBEDDING_DIMENSIONS).fill(0);
  const normalized = text.toLowerCase();
  if (normalized.includes('across')) {
    vector[3] = 1;
  } else if (normalized.includes('warning issued')) {
    vector[2] = 1;
  } else if (normalized.includes('hail')) {
    vector[4] = 1;
  } else if (
    normalized.includes('millbrook') ||
    normalized.includes('still there')
  ) {
    vector[5] = 1;
  } else {
    vector[1] = 1;
  }
  return vector;
}

/**
 * Copies the reviewed end-to-end dataset (11 messages: seven VERIFIED, one
 * GOLDEN_HOLDOUT, a reply child and an unlabelled ambiguous pair) into
 * `outputDir`. With `verifyNegative` the empty NON_ACTIONABLE parent of the
 * ambiguous pair is reviewed as a VERIFIED negative as well.
 */
export async function writeVerifiedE2eDataset(
  outputDir: string,
  options: { verifyNegative?: boolean } = {},
): Promise<void> {
  await copyFile(
    join(SOURCE_DIR, LABELED_DATASET_MANIFEST),
    join(outputDir, LABELED_DATASET_MANIFEST),
  );
  const rows = (await readFile(join(SOURCE_DIR, LABELED_DATASET_ROWS), 'utf8'))
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .map((row) =>
      options.verifyNegative && row.id === E2E_IDS.ambigParent
        ? { ...row, quality: 'VERIFIED', reviewed: true }
        : row,
    );
  await writeFile(
    join(outputDir, LABELED_DATASET_ROWS),
    rows.map((row) => `${JSON.stringify(row)}\n`).join(''),
    'utf8',
  );
}
