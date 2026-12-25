import { createHash } from 'crypto';
import { ClaimContextRelation, ProcessingStatus } from '../../common/enums';
import {
  validateRagExperienceIntegrity,
  type RagIntegrityDiagnostic,
  type RagIntegrityFatalReason,
  type RagIntegrityWarning,
} from '../rag-experience-integrity';
import {
  RAG_DATASET_SPLIT_GOLDEN,
  ragVersionCompatibility,
  type RagCompatibilityFilter,
  type RagVersionField,
  type RagVersionMetadata,
} from '../rag.constants';
import { bindDonorAntecedent } from '../claim-context-binding';
import type {
  ClaimSkeletonItem,
  LocationPlaceholderMapping,
} from '../claim-skeleton';

/**
 * Per-row audit of an active VERIFIED experience. Structural integrity and
 * version compatibility are independent axes, reported side by side.
 */

/** One active VERIFIED experience as the audit reader loads it (no text, no vector). */
export interface ExperienceAuditRow {
  id: string;
  /** Postgres text form, microseconds kept. */
  updatedAt: string;
  qualityStatus: string;
  retractedAt: string | null;
  resolvedClaims: unknown;
  claimSkeleton: unknown;
  locationPlaceholders: unknown;
  messageDecision: string | null;
  messageClass: string | null;
  versions: Required<RagVersionMetadata>;
  embeddingProvider: string | null;
  processingPath: string | null;
  pipelineVersion: string | null;
  runId: string | null;
  rawMessageId: string | null;
  sourceId: string | null;
  originalSourceId: string | null;
  originalExternalMessageId: string | null;
  /** Postgres text form, microseconds kept; null for runtime captures. */
  datasetCreatedAt: string | null;
  datasetVersion: string | null;
  sourceDumpHash: string | null;
  datasetRowId: string | null;
  datasetSplit: string | null;
  sourceNamespace: string | null;
  sourceEmojiSignature: string | null;
  embeddingPresent: boolean;
  runPresent: boolean;
  runCurrent: boolean;
  rawPresent: boolean;
  rawStatus: string | null;
}

/**
 * A compatibility field the audit checks: the version stamps retrieval
 * filters on, plus the embedding provider (vectors of different providers
 * never share a neighbourhood).
 */
export type RevalidationCompatibilityField =
  RagVersionField | 'embeddingProvider';

/** What a row must match to be retrievable by the running code. */
export interface RevalidationExpectation extends RagCompatibilityFilter {
  embeddingProvider: string;
}

export type RevalidationCategory =
  | 'multiReason'
  | 'antecedentOnlyUnresolved'
  | 'validButVersionIncompatible'
  | 'invalidOutsideRetrievalScope';

export const REVALIDATION_CATEGORIES: readonly RevalidationCategory[] = [
  'multiReason',
  'antecedentOnlyUnresolved',
  'validButVersionIncompatible',
  'invalidOutsideRetrievalScope',
];

export interface AuditedExperience {
  id: string;
  updatedAt: string;
  provenance: {
    origin: 'DATASET' | 'RUNTIME';
    datasetVersion: string | null;
    sourceDumpHash: string | null;
    datasetRowId: string | null;
    datasetSplit: string | null;
    processingPath: string | null;
    pipelineVersion: string | null;
    sourceNamespace: string | null;
    originalSourceId: string | null;
  };
  structural: {
    valid: boolean;
    fatalReasons: RagIntegrityFatalReason[];
    warnings: RagIntegrityWarning[];
    diagnostics: RagIntegrityDiagnostic[];
    diagnosticsTotal: number;
    diagnosticsTruncated: boolean;
  };
  compatibility: {
    compatible: boolean;
    missing: RevalidationCompatibilityField[];
    mismatched: RevalidationCompatibilityField[];
  };
  scope: {
    runPresent: boolean;
    runCurrent: boolean;
    rawPresent: boolean;
    rawStatus: string | null;
    golden: boolean;
    embeddingPresent: boolean;
    inRetrievalScope: boolean;
  };
  categories: RevalidationCategory[];
}

function experienceProvenance(
  row: ExperienceAuditRow,
): AuditedExperience['provenance'] {
  return {
    origin: row.datasetVersion ? 'DATASET' : 'RUNTIME',
    datasetVersion: row.datasetVersion,
    sourceDumpHash: row.sourceDumpHash,
    datasetRowId: row.datasetRowId,
    datasetSplit: row.datasetSplit,
    processingPath: row.processingPath,
    pipelineVersion: row.pipelineVersion,
    sourceNamespace: row.sourceNamespace,
    originalSourceId: row.originalSourceId,
  };
}

export function auditExperience(
  row: ExperienceAuditRow,
  expected: RevalidationExpectation,
): AuditedExperience {
  const structural = validateRagExperienceIntegrity(
    {
      resolvedClaims: row.resolvedClaims,
      claimSkeleton: row.claimSkeleton,
      locationPlaceholders: row.locationPlaceholders,
      messageDecision: row.messageDecision,
      messageClass: row.messageClass,
    },
    { mode: 'STRUCTURAL_ONLY' },
  );
  const versions = compatibilityOf(row, expected);
  const compatible =
    versions.missing.length === 0 && versions.mismatched.length === 0;
  const golden = row.datasetSplit === RAG_DATASET_SPLIT_GOLDEN;
  // The permanent conditions of RagExperienceQueryRepository.searchVerifiedExperience
  // (query-specific source/emoji scope excluded).
  const inRetrievalScope =
    row.runPresent &&
    row.runCurrent &&
    row.rawPresent &&
    row.rawStatus !== ProcessingStatus.SKIPPED &&
    !golden &&
    row.embeddingPresent &&
    compatible;
  const categories: RevalidationCategory[] = [];
  if (structural.fatalReasons.length > 1) {
    categories.push('multiReason');
  }
  if (antecedentOnlyUnresolved(row)) {
    categories.push('antecedentOnlyUnresolved');
  }
  if (structural.validForRetrieval && !compatible) {
    categories.push('validButVersionIncompatible');
  }
  if (!structural.validForRetrieval && !inRetrievalScope) {
    categories.push('invalidOutsideRetrievalScope');
  }
  return {
    id: row.id,
    updatedAt: row.updatedAt,
    provenance: experienceProvenance(row),
    structural: {
      valid: structural.validForRetrieval,
      fatalReasons: structural.fatalReasons,
      warnings: structural.warnings,
      diagnostics: structural.diagnostics,
      diagnosticsTotal: structural.diagnosticsTotal,
      diagnosticsTruncated: structural.diagnosticsTruncated,
    },
    compatibility: {
      compatible,
      missing: versions.missing,
      mismatched: versions.mismatched,
    },
    scope: {
      runPresent: row.runPresent,
      runCurrent: row.runCurrent,
      rawPresent: row.rawPresent,
      rawStatus: row.rawStatus,
      golden,
      embeddingPresent: row.embeddingPresent,
      inRetrievalScope,
    },
    categories,
  };
}

/** Version stamps and embedding provider against what the running code retrieves. */
function compatibilityOf(
  row: ExperienceAuditRow,
  expected: RevalidationExpectation,
): {
  missing: RevalidationCompatibilityField[];
  mismatched: RevalidationCompatibilityField[];
} {
  const versions = ragVersionCompatibility(row.versions, expected);
  const missing: RevalidationCompatibilityField[] = [...versions.missing];
  const mismatched: RevalidationCompatibilityField[] = [...versions.mismatched];
  if (!row.embeddingProvider) {
    missing.push('embeddingProvider');
  } else if (row.embeddingProvider !== expected.embeddingProvider) {
    mismatched.push('embeddingProvider');
  }
  return { missing, mismatched };
}

/**
 * An unresolved placeholder the skeleton never targets but binds as the
 * antecedent of a REROUTE/CONTINUATION claim (the validator counts it as
 * used, so it raises neither a warning nor a fatal reason).
 */
function antecedentOnlyUnresolved(row: ExperienceAuditRow): boolean {
  const skeleton = Array.isArray(row.claimSkeleton)
    ? (row.claimSkeleton as ClaimSkeletonItem[])
    : [];
  const claims = Array.isArray(row.resolvedClaims)
    ? (row.resolvedClaims as Array<Record<string, unknown>>)
    : [];
  const mapping =
    row.locationPlaceholders &&
    typeof row.locationPlaceholders === 'object' &&
    !Array.isArray(row.locationPlaceholders)
      ? (row.locationPlaceholders as LocationPlaceholderMapping)
      : {};
  const targeted = new Set(
    skeleton.map((item) => item?.locationPlaceholder).filter(Boolean),
  );
  return skeleton.some((item, index) => {
    if (
      item?.contextRelation !== ClaimContextRelation.REROUTE &&
      item?.contextRelation !== ClaimContextRelation.CONTINUATION
    ) {
      return false;
    }
    const bound = bindDonorAntecedent(item, claims[index], mapping);
    if (!bound.ok || targeted.has(bound.placeholder)) {
      return false;
    }
    const meta = mapping[bound.placeholder];
    return Boolean(meta) && (!meta?.regionId || meta?.unresolved === true);
  });
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
