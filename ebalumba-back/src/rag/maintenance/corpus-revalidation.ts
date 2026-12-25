import {
  RAG_INTEGRITY_FATAL_REASONS,
  RAG_INTEGRITY_VALIDATOR_VERSION,
  RAG_INTEGRITY_WARNINGS,
  type RagIntegrityFatalReason,
  type RagIntegrityWarning,
} from '../rag-experience-integrity';
import {
  RAG_COMPATIBLE_SCHEMA_VERSIONS,
  RAG_CONTEXT_REPRESENTATION_VERSION,
  RAG_EVALUATOR_VERSION,
} from '../rag.constants';
import { PROCESSING_PIPELINE_VERSION } from '../../processing/pipeline-version';
import {
  collapseByOriginalMessage,
  originalMessageKey,
  type MessageIdentityRow,
} from '../message-identity';
import type { DbIdentity } from './db-identity';
import {
  REVALIDATION_CATEGORIES,
  auditExperience,
  type AuditedExperience,
  type ExperienceAuditRow,
  type RevalidationCategory,
  type RevalidationCompatibilityField,
  type RevalidationExpectation,
} from './corpus-revalidation.audit';
import type { REVALIDATE_ARTIFACT_FORMAT } from './corpus-revalidation.artifact';

export {
  REVALIDATION_CATEGORIES,
  auditExperience,
  type AuditedExperience,
  type ExperienceAuditRow,
  type RevalidationCategory,
  type RevalidationCompatibilityField,
  type RevalidationExpectation,
} from './corpus-revalidation.audit';
export {
  REVALIDATE_ARTIFACT_FORMAT,
  REVALIDATE_ARTIFACT_FORMAT_VERSION,
  buildRevalidationArtifact,
  payloadSha256,
  summarizeRevalidation,
  verifyRevalidationArtifact,
} from './corpus-revalidation.artifact';

/**
 * Read-only revalidation of the active VERIFIED corpus. Pure: rows in, audit
 * payload out. Structural integrity and version compatibility are independent
 * axes. The audit only reports; nothing changes a row because of it.
 */

/** A structurally invalid row and its fatal reasons. */
export interface StructurallyInvalidRow {
  id: string;
  fatalReasons: RagIntegrityFatalReason[];
}

/**
 * Which in-scope rows retrieval never returns because they are copies of a
 * source message whose newest row is retained (`collapseByOriginalMessage`,
 * the in-memory form of the search query's `NOT EXISTS` newer-row rule).
 */
export interface IdentityCollapse {
  status: 'evaluated';
  /** In-scope rows retained: one per source message. */
  retained: number;
  collapsed: Array<{ id: string; retainedId: string }>;
}

export interface RevalidationPayload {
  target: DbIdentity;
  corpusRevision: number | null;
  expected: RevalidationExpectation & {
    contextRepresentationVersion: string;
    compatibleSchemaVersions: readonly string[];
  };
  codeVersions: {
    integrityValidatorVersion: string;
    pipelineVersion: string;
    evaluatorVersion: string;
  };
  scope: { auditedQuality: 'VERIFIED'; retracted: false };
  identityCollapse: IdentityCollapse;
  counts: {
    scanned: number;
    structurallyValid: number;
    structurallyInvalid: number;
    versionCompatible: number;
    versionIncompatible: number;
    inRetrievalScope: number;
    outsideRetrievalScope: number;
    fatalReasons: Partial<Record<RagIntegrityFatalReason, number>>;
    warnings: Partial<Record<RagIntegrityWarning, number>>;
    compatibilityMissing: Partial<
      Record<RevalidationCompatibilityField, number>
    >;
    compatibilityMismatched: Partial<
      Record<RevalidationCompatibilityField, number>
    >;
  };
  categories: Record<RevalidationCategory, { count: number; ids: string[] }>;
  /** Every row with a structural fatal reason, in id order. */
  invalidRows: StructurallyInvalidRow[];
  rows: AuditedExperience[];
}

export interface RevalidationArtifact {
  format: typeof REVALIDATE_ARTIFACT_FORMAT;
  formatVersion: number;
  /** Outside the hashed payload, so the same data keeps the same hash. */
  generatedAt: string;
  payloadSha256: string;
  payload: RevalidationPayload;
}

export function buildRevalidationPayload(input: {
  target: DbIdentity;
  rows: ExperienceAuditRow[];
  corpusRevision: number | null;
  expected: RevalidationExpectation;
}): RevalidationPayload {
  const audited = [...input.rows]
    .sort((left, right) => compareIds(left.id, right.id))
    .map((row) => auditExperience(row, input.expected));
  const { counts, categories, invalidRows } = tallyAudited(audited);
  return {
    target: input.target,
    corpusRevision: input.corpusRevision,
    ...auditVersionContract(input.expected),
    scope: { auditedQuality: 'VERIFIED', retracted: false },
    identityCollapse: identityCollapseOf(input.rows, audited),
    counts: {
      ...counts,
      fatalReasons: ordered(counts.fatalReasons, RAG_INTEGRITY_FATAL_REASONS),
      warnings: ordered(counts.warnings, RAG_INTEGRITY_WARNINGS),
    },
    categories,
    invalidRows,
    rows: audited,
  };
}

/**
 * The expected versions and code versions an audit records, so audits made
 * under different contracts are never compared with each other.
 */
function auditVersionContract(
  expected: RevalidationExpectation,
): Pick<RevalidationPayload, 'expected' | 'codeVersions'> {
  return {
    expected: {
      ...expected,
      contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
      compatibleSchemaVersions: [...RAG_COMPATIBLE_SCHEMA_VERSIONS],
    },
    codeVersions: {
      integrityValidatorVersion: RAG_INTEGRITY_VALIDATOR_VERSION,
      pipelineVersion: PROCESSING_PIPELINE_VERSION,
      evaluatorVersion: RAG_EVALUATOR_VERSION,
    },
  };
}

function identityCollapseOf(
  rows: ExperienceAuditRow[],
  audited: AuditedExperience[],
): IdentityCollapse {
  const inScope = new Set(
    audited.filter((row) => row.scope.inRetrievalScope).map((row) => row.id),
  );
  const candidates: MessageIdentityRow[] = rows
    .filter((row) => inScope.has(row.id))
    .map((row) => ({
      id: row.id,
      rawMessageId: row.rawMessageId ?? '',
      originalSourceId: row.originalSourceId,
      originalExternalMessageId: row.originalExternalMessageId,
      datasetCreatedAt: row.datasetCreatedAt,
      updatedAt: row.updatedAt,
    }));
  const retainedByKey = new Map(
    collapseByOriginalMessage(candidates).map((row) => [
      originalMessageKey(row),
      row.id,
    ]),
  );
  const collapsed = candidates.flatMap((row) => {
    const retainedId = retainedByKey.get(originalMessageKey(row));
    return retainedId && retainedId !== row.id
      ? [{ id: row.id, retainedId }]
      : [];
  });
  return {
    status: 'evaluated',
    retained: retainedByKey.size,
    collapsed: collapsed.sort((left, right) => compareIds(left.id, right.id)),
  };
}

interface AuditTally {
  counts: RevalidationPayload['counts'];
  categories: RevalidationPayload['categories'];
  invalidRows: StructurallyInvalidRow[];
}

function tallyAudited(audited: AuditedExperience[]): AuditTally {
  const counts: RevalidationPayload['counts'] = {
    scanned: audited.length,
    structurallyValid: 0,
    structurallyInvalid: 0,
    versionCompatible: 0,
    versionIncompatible: 0,
    inRetrievalScope: 0,
    outsideRetrievalScope: 0,
    fatalReasons: {},
    warnings: {},
    compatibilityMissing: {},
    compatibilityMismatched: {},
  };
  const categories = Object.fromEntries(
    REVALIDATION_CATEGORIES.map((name) => [
      name,
      { count: 0, ids: [] as string[] },
    ]),
  ) as RevalidationPayload['categories'];
  const invalidRows: StructurallyInvalidRow[] = [];
  for (const row of audited) {
    if (!row.structural.valid) {
      invalidRows.push({
        id: row.id,
        fatalReasons: row.structural.fatalReasons,
      });
    }
    countAuditedRow(counts, row);
    for (const category of row.categories) {
      categories[category].count += 1;
      categories[category].ids.push(row.id);
    }
  }
  return { counts, categories, invalidRows };
}

function countAuditedRow(
  counts: RevalidationPayload['counts'],
  row: AuditedExperience,
): void {
  if (row.structural.valid) {
    counts.structurallyValid += 1;
  } else {
    counts.structurallyInvalid += 1;
  }
  if (row.compatibility.compatible) {
    counts.versionCompatible += 1;
  } else {
    counts.versionIncompatible += 1;
  }
  if (row.scope.inRetrievalScope) {
    counts.inRetrievalScope += 1;
  } else {
    counts.outsideRetrievalScope += 1;
  }
  for (const reason of row.structural.fatalReasons) {
    increment(counts.fatalReasons, reason);
  }
  for (const warning of row.structural.warnings) {
    increment(counts.warnings, warning);
  }
  for (const field of row.compatibility.missing) {
    increment(counts.compatibilityMissing, field);
  }
  for (const field of row.compatibility.mismatched) {
    increment(counts.compatibilityMismatched, field);
  }
}

function ordered<K extends string>(
  counts: Partial<Record<K, number>>,
  order: readonly K[],
): Partial<Record<K, number>> {
  return Object.fromEntries(
    order.filter((key) => counts[key]).map((key) => [key, counts[key]]),
  ) as Partial<Record<K, number>>;
}

function increment<K extends string>(
  counts: Partial<Record<K, number>>,
  key: K,
): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
