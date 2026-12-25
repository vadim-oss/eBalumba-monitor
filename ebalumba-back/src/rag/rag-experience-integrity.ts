import { ResolvedClaimSchema } from '../ai/schemas/resolved-claim.schema';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import type {
  ClaimSkeletonItem,
  LocationPlaceholderMapping,
} from './claim-skeleton';
import { messageLevelLabelViolation } from './dataset/message-level-label';
import {
  ragVersionCompatibility,
  type RagCompatibilityFilter,
  type RagVersionMetadata,
} from './rag.constants';
import { checkHierarchicalPlaceholders } from './hierarchical-placeholder-integrity';
import {
  checkClaimPairs,
  checkUnusedPlaceholders,
  Findings,
} from './rag-experience-integrity.checks';
import { isRecord } from './snapshot-record';

export { RAG_INTEGRITY_MAX_DIAGNOSTICS } from './rag-experience-integrity.checks';

/**
 * Version of the integrity policy (fatal/warning semantics). Bump it whenever
 * a code is added or removed or a rule changes what it flags: audit artifacts
 * record it, so audits made under different policies are never compared.
 */
export const RAG_INTEGRITY_VALIDATOR_VERSION = '2';

/** Stable fatal reason codes, in the order they are reported. */
export const RAG_INTEGRITY_FATAL_REASONS = [
  'MALFORMED_CLAIMS',
  'MALFORMED_SKELETON',
  'MALFORMED_PLACEHOLDERS',
  'SKELETON_CLAIM_COUNT_MISMATCH',
  'SKELETON_CLAIM_MISMATCH',
  'SKELETON_CONTEXT_MISMATCH',
  'TARGET_PLACEHOLDER_MISSING',
  'PLACEHOLDER_NOT_IN_MAPPING',
  'PLACEHOLDER_UNRESOLVED',
  'PLACEHOLDER_CANDIDATE_CONFLICT',
  'PLACEHOLDER_REGION_MISMATCH',
  'PLACEHOLDER_PROVENANCE_MISMATCH',
  // Hierarchical grammar.
  'PLACEHOLDER_NAME_INVALID',
  'PLACEHOLDER_GEO_MISMATCH',
  'PLACEHOLDER_ANCESTRY_INVALID',
  'STATE_GROUP_CONFLICT',
  'PLACEHOLDER_ORDINAL_DUPLICATE',
  'REPLY_ANTECEDENT_UNBOUND',
  // Message-level codes of messageLevelLabelViolation(), reused as is.
  'UNRESOLVED_NOT_REVIEWABLE',
  'INVALID_NEGATIVE_LABEL',
  'ACTIONABLE_CLASS_CLAIMS_MISMATCH',
  'MISSING_VERSION_METADATA',
  'INCOMPATIBLE_VERSIONS',
] as const;

/** The fatal codes that come from messageLevelLabelViolation(). */
export const RAG_INTEGRITY_MESSAGE_LEVEL_REASONS = [
  'UNRESOLVED_NOT_REVIEWABLE',
  'INVALID_NEGATIVE_LABEL',
  'ACTIONABLE_CLASS_CLAIMS_MISMATCH',
] as const satisfies readonly RagIntegrityFatalReason[];

/** Stable warning codes, in the order they are reported. */
export const RAG_INTEGRITY_WARNINGS = [
  // Rows imported without a message-level label.
  'MISSING_MESSAGE_DECISION',
  // Not referenced by the skeleton; its role is classified separately.
  'UNUSED_UNRESOLVED_PLACEHOLDER',
  'UNUSED_PLACEHOLDER',
] as const;

export type RagIntegrityFatalReason =
  (typeof RAG_INTEGRITY_FATAL_REASONS)[number];
export type RagIntegrityWarning = (typeof RAG_INTEGRITY_WARNINGS)[number];

/**
 * Explicit version policy: STRUCTURAL_ONLY never looks at versions;
 * COMPATIBILITY_REQUIRED (retrieval, promotion) treats missing version
 * metadata as fatal instead of silently skipping the check.
 */
export type RagIntegrityMode =
  | { mode: 'STRUCTURAL_ONLY' }
  | {
      mode: 'COMPATIBILITY_REQUIRED';
      expectedVersions: RagCompatibilityFilter;
    };

/** Stored experience representation; jsonb columns are taken as they are. */
export interface RagExperienceIntegrityInput {
  resolvedClaims: unknown;
  claimSkeleton: unknown;
  locationPlaceholders: unknown;
  messageDecision?: unknown;
  messageClass?: unknown;
  versions?: RagVersionMetadata | null;
}

/** Structure only: never message text. */
export interface RagIntegrityDiagnostic {
  code: RagIntegrityFatalReason | RagIntegrityWarning;
  claimIndex?: number;
  placeholder?: string;
  field?: string;
}

export interface RagExperienceIntegrityResult {
  mode: RagIntegrityMode['mode'];
  /** No fatal reason under the selected mode. */
  validForRetrieval: boolean;
  fatalReasons: RagIntegrityFatalReason[];
  warnings: RagIntegrityWarning[];
  /** First RAG_INTEGRITY_MAX_DIAGNOSTICS findings. */
  diagnostics: RagIntegrityDiagnostic[];
  diagnosticsTotal: number;
  diagnosticsTruncated: boolean;
}

/**
 * Whether a stored experience is structurally safe to vote in Local RAG
 * consensus or to donate claims. Pure and deterministic: no database, LLM,
 * clock or mutation of the input, and it never throws on malformed jsonb.
 */
export function validateRagExperienceIntegrity(
  input: RagExperienceIntegrityInput,
  check: RagIntegrityMode,
): RagExperienceIntegrityResult {
  const findings = new Findings();
  const claims = parseClaims(input.resolvedClaims, findings);
  const skeleton = parseSkeleton(input.claimSkeleton, findings);
  const mapping = parseMapping(input.locationPlaceholders, findings);

  if (claims && skeleton && claims.length !== skeleton.length) {
    findings.addFatal('SKELETON_CLAIM_COUNT_MISMATCH', {
      field: `claims=${claims.length},skeleton=${skeleton.length}`,
    });
  }
  const referenced = referencedPlaceholders(skeleton);
  if (claims && skeleton && mapping) {
    checkClaimPairs(claims, skeleton, mapping, findings, referenced);
  }
  if (skeleton && mapping) {
    checkUnusedPlaceholders(mapping, referenced, findings);
  }
  if (mapping) {
    checkHierarchy(mapping, findings);
  }
  checkMessageLevel(input, findings);
  if (check.mode === 'COMPATIBILITY_REQUIRED') {
    checkVersions(input.versions, check.expectedVersions, findings);
  }
  return integrityResult(check.mode, findings);
}

function referencedPlaceholders(
  skeleton: Array<ClaimSkeletonItem | undefined> | null,
): Set<string> {
  const referenced = new Set<string>();
  for (const item of skeleton ?? []) {
    if (item?.locationPlaceholder) {
      referenced.add(item.locationPlaceholder);
    }
  }
  return referenced;
}

/** Every mapping must follow the hierarchical placeholder grammar. */
function checkHierarchy(
  mapping: LocationPlaceholderMapping,
  findings: Findings,
): void {
  for (const finding of checkHierarchicalPlaceholders(mapping)) {
    findings.addFatal(finding.code, {
      placeholder: finding.placeholder,
      ...(finding.field ? { field: finding.field } : {}),
    });
  }
}

function integrityResult(
  mode: RagIntegrityMode['mode'],
  findings: Findings,
): RagExperienceIntegrityResult {
  const fatalReasons = RAG_INTEGRITY_FATAL_REASONS.filter((code) =>
    findings.fatal.has(code),
  );
  return {
    mode,
    validForRetrieval: fatalReasons.length === 0,
    fatalReasons,
    warnings: RAG_INTEGRITY_WARNINGS.filter((code) =>
      findings.warnings.has(code),
    ),
    diagnostics: findings.diagnostics,
    diagnosticsTotal: findings.total,
    diagnosticsTruncated: findings.total > findings.diagnostics.length,
  };
}

function parseClaims(
  value: unknown,
  findings: Findings,
): Array<ResolvedClaim | undefined> | null {
  if (!Array.isArray(value)) {
    findings.addFatal('MALFORMED_CLAIMS');
    return null;
  }
  return value.map((raw: unknown, claimIndex) => {
    const parsed = ResolvedClaimSchema.safeParse(raw);
    if (!parsed.success) {
      findings.addFatal('MALFORMED_CLAIMS', { claimIndex });
      return undefined;
    }
    return parsed.data;
  });
}

function parseSkeleton(
  value: unknown,
  findings: Findings,
): Array<ClaimSkeletonItem | undefined> | null {
  if (!Array.isArray(value)) {
    findings.addFatal('MALFORMED_SKELETON');
    return null;
  }
  return value.map((raw: unknown, claimIndex) => {
    if (!isSkeletonItem(raw)) {
      findings.addFatal('MALFORMED_SKELETON', { claimIndex });
      return undefined;
    }
    return raw;
  });
}

/**
 * A skeleton item as far as the structural check reads it: string `kind` and
 * `action` and a string or absent `locationPlaceholder`. The remaining fields
 * are compared against the resolved claim by the pair checks.
 */
function isSkeletonItem(value: unknown): value is ClaimSkeletonItem {
  return (
    isRecord(value) &&
    typeof value.kind === 'string' &&
    typeof value.action === 'string' &&
    (value.locationPlaceholder == null ||
      typeof value.locationPlaceholder === 'string')
  );
}

function parseMapping(
  value: unknown,
  findings: Findings,
): LocationPlaceholderMapping | null {
  if (!isRecord(value)) {
    findings.addFatal('MALFORMED_PLACEHOLDERS');
    return null;
  }
  let valid = true;
  for (const [placeholder, meta] of Object.entries(value)) {
    if (
      !isRecord(meta) ||
      !(meta.regionId == null || typeof meta.regionId === 'string')
    ) {
      findings.addFatal('MALFORMED_PLACEHOLDERS', { placeholder });
      valid = false;
    }
  }
  return valid ? (value as LocationPlaceholderMapping) : null;
}

function checkMessageLevel(
  input: RagExperienceIntegrityInput,
  findings: Findings,
): void {
  const violation = messageLevelLabelViolation({
    messageDecision: input.messageDecision,
    messageClass: input.messageClass,
    resolvedClaims: input.resolvedClaims,
  });
  if (!violation) {
    return;
  }
  if (violation === 'MISSING_MESSAGE_DECISION') {
    findings.addWarning(violation);
    return;
  }
  findings.addFatal(violation);
}

function checkVersions(
  versions: RagVersionMetadata | null | undefined,
  expected: RagCompatibilityFilter,
  findings: Findings,
): void {
  if (!isRecord(versions)) {
    findings.addFatal('MISSING_VERSION_METADATA', { field: 'versions' });
    return;
  }
  const { missing, mismatched } = ragVersionCompatibility(versions, expected);
  for (const field of missing) {
    findings.addFatal('MISSING_VERSION_METADATA', { field });
  }
  for (const field of mismatched) {
    findings.addFatal('INCOMPATIBLE_VERSIONS', { field });
  }
}
