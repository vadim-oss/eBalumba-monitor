import { ClaimContextRelation, ClaimLocationSource } from '../common/enums';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import {
  buildClaimSkeleton,
  claimSkeletonKeyFields,
  mostSpecificClaimLocation,
  occurrencesOf,
  type ClaimSkeletonItem,
  type LocationPlaceholderMapping,
  type LocationPlaceholderMeta,
} from './claim-skeleton';
import {
  bindDonorAntecedent,
  claimContextConflict,
} from './claim-context-binding';
import type {
  RagIntegrityDiagnostic,
  RagIntegrityFatalReason,
  RagIntegrityWarning,
} from './rag-experience-integrity';

export const RAG_INTEGRITY_MAX_DIAGNOSTICS = 20;

type Finding = Omit<RagIntegrityDiagnostic, 'code'>;

/** Collects fatal and warning codes and the first diagnostics. */
export class Findings {
  readonly fatal = new Set<RagIntegrityFatalReason>();
  readonly warnings = new Set<RagIntegrityWarning>();
  readonly diagnostics: RagIntegrityDiagnostic[] = [];
  total = 0;

  addFatal(code: RagIntegrityFatalReason, finding: Finding = {}): void {
    this.fatal.add(code);
    this.record({ code, ...finding });
  }

  addWarning(code: RagIntegrityWarning, finding: Finding = {}): void {
    this.warnings.add(code);
    this.record({ code, ...finding });
  }

  private record(diagnostic: RagIntegrityDiagnostic): void {
    this.total += 1;
    if (this.diagnostics.length < RAG_INTEGRITY_MAX_DIAGNOSTICS) {
      this.diagnostics.push(diagnostic);
    }
  }
}

/**
 * Per-claim checks of the aligned claim/skeleton pairs. Antecedents bound by
 * REROUTE/CONTINUATION items are added to `referenced`.
 */
export function checkClaimPairs(
  claims: Array<ResolvedClaim | undefined>,
  skeleton: Array<ClaimSkeletonItem | undefined>,
  mapping: LocationPlaceholderMapping,
  findings: Findings,
  referenced: Set<string>,
): void {
  const pairs = Math.min(claims.length, skeleton.length);
  for (let index = 0; index < pairs; index += 1) {
    const claim = claims[index];
    const item = skeleton[index];
    if (!claim || !item) {
      continue;
    }
    checkSemantics(index, item, claim, mapping, findings);
    checkPlaceholder(index, item, claim, mapping, findings);
    checkContext(index, item, claim, mapping, findings, referenced);
  }
}

/**
 * Every consensus field except the placeholder (checked by the placeholder
 * codes) must equal what the skeleton builder derives from the stored claim.
 */
function checkSemantics(
  claimIndex: number,
  item: ClaimSkeletonItem,
  claim: ResolvedClaim,
  mapping: LocationPlaceholderMapping,
  findings: Findings,
): void {
  const [rebuilt] = buildClaimSkeleton([claim], mapping).claimSkeleton;
  if (!rebuilt) {
    return;
  }
  const stored: Record<string, unknown> = claimSkeletonKeyFields(item);
  const expected: Record<string, unknown> = claimSkeletonKeyFields(rebuilt);
  for (const field of Object.keys(expected)) {
    if (field === 'locationPlaceholder') {
      continue;
    }
    if ((stored[field] ?? null) !== (expected[field] ?? null)) {
      findings.addFatal('SKELETON_CLAIM_MISMATCH', { claimIndex, field });
    }
  }
}

function checkPlaceholder(
  claimIndex: number,
  item: ClaimSkeletonItem,
  claim: ResolvedClaim,
  mapping: LocationPlaceholderMapping,
  findings: Findings,
): void {
  const target = mostSpecificClaimLocation(claim).regionId;
  const placeholder = item.locationPlaceholder ?? null;
  if (!placeholder) {
    // DEFAULT claims take the source default region instead of a placeholder.
    if (target && item.locationSource !== ClaimLocationSource.DEFAULT) {
      findings.addFatal('TARGET_PLACEHOLDER_MISSING', { claimIndex });
    }
    return;
  }
  const meta = Object.prototype.hasOwnProperty.call(mapping, placeholder)
    ? mapping[placeholder]
    : undefined;
  if (!meta) {
    findings.addFatal('PLACEHOLDER_NOT_IN_MAPPING', {
      claimIndex,
      placeholder,
    });
    return;
  }
  if (!meta.regionId || meta.unresolved === true) {
    findings.addFatal('PLACEHOLDER_UNRESOLVED', {
      claimIndex,
      placeholder,
      field: meta.regionId ? 'unresolved' : 'regionId',
    });
  } else {
    if (!regionInCandidateGroup(meta)) {
      findings.addFatal('PLACEHOLDER_CANDIDATE_CONFLICT', {
        claimIndex,
        placeholder,
      });
    }
    if (target !== meta.regionId) {
      findings.addFatal('PLACEHOLDER_REGION_MISMATCH', {
        claimIndex,
        placeholder,
      });
    }
  }
  // Same rule as the resolver's LOC_PROVENANCE_MISMATCH on the query side.
  const provenances = new Set(
    occurrencesOf(meta).map((occurrence) => occurrence.provenance),
  );
  if (provenances.size > 0 && !provenances.has(item.locationSource)) {
    findings.addFatal('PLACEHOLDER_PROVENANCE_MISMATCH', {
      claimIndex,
      placeholder,
      field: item.locationSource,
    });
  }
}

/** A kept candidate group records the original ambiguity; it is not fatal. */
function regionInCandidateGroup(meta: LocationPlaceholderMeta): boolean {
  const group = Array.isArray(meta.candidateGroup) ? meta.candidateGroup : [];
  return (
    group.length === 0 ||
    group.some((candidate) => candidate?.regionId === meta.regionId)
  );
}

function checkContext(
  claimIndex: number,
  item: ClaimSkeletonItem,
  claim: ResolvedClaim,
  mapping: LocationPlaceholderMapping,
  findings: Findings,
  referenced: Set<string>,
): void {
  if (claimContextConflict(item, claim)) {
    findings.addFatal('SKELETON_CONTEXT_MISMATCH', { claimIndex });
  }
  if (
    item.contextRelation !== ClaimContextRelation.REROUTE &&
    item.contextRelation !== ClaimContextRelation.CONTINUATION
  ) {
    return;
  }
  const bound = bindDonorAntecedent(item, claim, mapping);
  if (bound.ok) {
    referenced.add(bound.placeholder);
    return;
  }
  if (bound.failure !== 'CONTEXT_CONFLICT') {
    findings.addFatal('REPLY_ANTECEDENT_UNBOUND', {
      claimIndex,
      field: bound.failure,
    });
  }
}

export function checkUnusedPlaceholders(
  mapping: LocationPlaceholderMapping,
  referenced: Set<string>,
  findings: Findings,
): void {
  for (const [placeholder, meta] of Object.entries(mapping)) {
    if (referenced.has(placeholder)) {
      continue;
    }
    if (!meta.regionId || meta.unresolved === true) {
      findings.addWarning('UNUSED_UNRESOLVED_PLACEHOLDER', { placeholder });
    } else {
      findings.addWarning('UNUSED_PLACEHOLDER', { placeholder });
    }
  }
}
