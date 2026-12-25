import { createHash } from 'crypto';
import { readFile, writeFile } from 'fs/promises';
import { join } from 'path';
import { LABELED_DATASET_ROWS } from '../labeled-dataset';

export async function sha256File(path: string): Promise<string> {
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
}

/**
 * Fixture message-level label. A fixture row may set the fields explicitly
 * (null included, to model a label without them); otherwise the test data
 * gets a consistent default. Product code never infers these.
 */
export function fixtureMessageLevel(row: Record<string, unknown>): {
  messageDecision: string | null;
  messageClass: string | null;
  decisionConfidence: number | null;
  messageEvidence: string | null;
} {
  const claims = Array.isArray(row.resolvedClaims)
    ? (row.resolvedClaims as Array<{ kind?: string }>)
    : [];
  const actionable = claims.length > 0;
  const derivedClass = claims.some((claim) => claim.kind === 'THREAT')
    ? 'THREAT'
    : actionable
      ? 'INFO'
      : 'OTHER';
  return {
    messageDecision:
      'messageDecision' in row
        ? ((row.messageDecision as string | null) ?? null)
        : actionable
          ? 'ACTIONABLE'
          : 'NON_ACTIONABLE',
    messageClass:
      'messageClass' in row
        ? ((row.messageClass as string | null) ?? null)
        : derivedClass,
    decisionConfidence:
      typeof row.decisionConfidence === 'number' ? row.decisionConfidence : 0.9,
    messageEvidence:
      typeof row.messageEvidence === 'string' ? row.messageEvidence : '',
  };
}

async function readRows(dir: string): Promise<Array<Record<string, unknown>>> {
  const raw = await readFile(join(dir, LABELED_DATASET_ROWS), 'utf8');
  return raw
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

async function writeRows(
  dir: string,
  rows: Array<Record<string, unknown>>,
): Promise<void> {
  await writeFile(
    join(dir, LABELED_DATASET_ROWS),
    rows.map((row) => `${JSON.stringify(row)}\n`).join(''),
    'utf8',
  );
}

/** Context fields an embedded row always carries, with their empty values. */
const EMBEDDED_ROW_DEFAULTS: Record<string, unknown> = {
  embeddingProvider: 'local-transformers',
  contextRepresentation: '',
  canonicalText: '',
  claimSkeleton: [],
  locationPlaceholders: {},
  sourceNamespace: null,
  sourceEmojiTokens: [],
  sourceEmojiSignature: null,
};

/**
 * Test-only: gives every labeled fixture row (claims present or embedded) the
 * default message-level label of {@link fixtureMessageLevel}, and every
 * embedded row the empty context fields it lacks, so specs can write rows
 * with only the fields they are about.
 */
export async function completeFixtureRows(dir: string): Promise<void> {
  const rows = await readRows(dir);
  await writeRows(
    dir,
    rows.map((row) => {
      const embedded = Array.isArray(row.embedding);
      if (!embedded && !Array.isArray(row.resolvedClaims)) {
        return row;
      }
      const defaults = embedded ? EMBEDDED_ROW_DEFAULTS : {};
      const completed: Record<string, unknown> = { ...row };
      for (const [key, value] of Object.entries(defaults)) {
        completed[key] = row[key] ?? value;
      }
      return { ...completed, ...fixtureMessageLevel(row) };
    }),
  );
}

/** Test-only: overwrites fields of one row, e.g. to model a tampered label. */
export async function rewriteRowFields(
  dir: string,
  id: string,
  fields: Record<string, unknown>,
): Promise<void> {
  const rows = await readRows(dir);
  if (!rows.some((row) => row.id === id)) {
    throw new Error(`No fixture row ${id}`);
  }
  await writeRows(
    dir,
    rows.map((row) => (row.id === id ? { ...row, ...fields } : row)),
  );
}
