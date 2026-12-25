import { stableSerialize } from '../../common/logging/stable-serialize';
import { isCompleteDbIdentity } from './db-identity';
import { sha256 } from './corpus-revalidation.audit';
import type {
  RevalidationArtifact,
  RevalidationPayload,
} from './corpus-revalidation';

export const REVALIDATE_ARTIFACT_FORMAT = 'rag-corpus-revalidate';
/** Artifact format: target database identity, integrity policy version and the invalid-row list of the VERIFIED corpus. */
export const REVALIDATE_ARTIFACT_FORMAT_VERSION = 4;

export function payloadSha256(payload: RevalidationPayload): string {
  return sha256(stableSerialize(payload));
}

export function buildRevalidationArtifact(
  payload: RevalidationPayload,
  generatedAt: string,
): RevalidationArtifact {
  return {
    format: REVALIDATE_ARTIFACT_FORMAT,
    formatVersion: REVALIDATE_ARTIFACT_FORMAT_VERSION,
    generatedAt,
    payloadSha256: payloadSha256(payload),
    payload,
  };
}

/**
 * Problems of a parsed artifact (empty = usable): format, hash, target
 * identity, policy version and the consistency of its counts and lists.
 */
export function verifyRevalidationArtifact(value: unknown): string[] {
  const artifact = value as Partial<RevalidationArtifact> | null;
  if (!artifact || typeof artifact !== 'object') {
    return ['artifact is not an object'];
  }
  const problems = envelopeProblems(artifact);
  const payload = artifact.payload;
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.rows)) {
    problems.push('missing payload rows');
    return problems;
  }
  if (artifact.payloadSha256 !== payloadSha256(payload)) {
    problems.push('payloadSha256 does not match the payload');
  }
  if (artifact.formatVersion === REVALIDATE_ARTIFACT_FORMAT_VERSION) {
    problems.push(...currentFormatProblems(payload));
  }
  if (!Array.isArray(payload.invalidRows)) {
    problems.push('missing invalidRows');
    return problems;
  }
  problems.push(...invalidRowProblems(payload));
  return problems;
}

function envelopeProblems(artifact: Partial<RevalidationArtifact>): string[] {
  const problems: string[] = [];
  if (artifact.format !== REVALIDATE_ARTIFACT_FORMAT) {
    problems.push('unexpected format');
  }
  if (Number(artifact.formatVersion) !== REVALIDATE_ARTIFACT_FORMAT_VERSION) {
    problems.push('unexpected formatVersion');
  }
  if (typeof artifact.generatedAt !== 'string') {
    problems.push('missing generatedAt');
  }
  return problems;
}

/** Fields the current format version requires. */
function currentFormatProblems(payload: RevalidationPayload): string[] {
  const problems: string[] = [];
  if (!isCompleteDbIdentity(payload.target)) {
    problems.push('missing or incomplete target database identity');
  }
  if (typeof payload.codeVersions?.integrityValidatorVersion !== 'string') {
    problems.push('missing integrityValidatorVersion');
  }
  return problems;
}

function invalidRowProblems(payload: RevalidationPayload): string[] {
  const problems: string[] = [];
  if (payload.counts?.scanned !== payload.rows.length) {
    problems.push('counts.scanned does not match rows');
  }
  const listed = payload.invalidRows.map((item) => item.id);
  if (new Set(listed).size !== listed.length) {
    problems.push('invalidRows repeats an id');
  }
  const invalid = payload.rows
    .filter((row) => row.structural?.valid === false)
    .map((row) => row.id);
  if (
    stableSerialize([...invalid].sort()) !== stableSerialize([...listed].sort())
  ) {
    problems.push('invalidRows differs from the structurally invalid rows');
  }
  return problems;
}

/** Bounded stdout summary; the artifact holds everything. */
export function summarizeRevalidation(
  artifact: RevalidationArtifact,
  artifactPath: string,
  details: number,
) {
  const { payload } = artifact;
  return {
    status: 'ok',
    artifactPath,
    payloadSha256: artifact.payloadSha256,
    corpusRevision: payload.corpusRevision,
    counts: payload.counts,
    categories: Object.fromEntries(
      Object.entries(payload.categories).map(([name, value]) => [
        name,
        { count: value.count, ids: value.ids.slice(0, details) },
      ]),
    ),
    invalidRows: {
      count: payload.invalidRows.length,
      first: payload.invalidRows.slice(0, details),
      truncated: payload.invalidRows.length > details,
    },
    identityCollapse: {
      status: payload.identityCollapse.status,
      retained: payload.identityCollapse.retained,
      collapsed: payload.identityCollapse.collapsed.length,
    },
  };
}
