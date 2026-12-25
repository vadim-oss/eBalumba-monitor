import { unique } from './rag-snapshot-fields';
import {
  MessageClass,
  MessageDecision,
  RagShadowGateDecision,
  SignalKind,
} from '../common/enums';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import { validateGateClaims } from './local-resolution-claim-validation';
import {
  resolveFromVerifiedNeighbors,
  type LocationAllowlist,
} from './local-experience-resolver';
import { resolveNonActionableFromVerifiedNeighbors } from './local-non-actionable-resolver';
import {
  applySourceEmojiScope,
  type EmojiScopeMode,
} from './source-emoji-scope';
import {
  ACTIONABLE_TARGET_MISSING,
  actionableTargetMissing,
  mappingHasUnresolvedPlaceholder,
  unresolvedLocationBlockers,
} from './rag-confidence-gate';
import type { RagGateConfig } from './rag-gate-config';
import {
  filterValidNeighbours,
  type NeighbourIntegrityDiagnostics,
} from './neighbour-integrity-filter';
import type { RagCompatibilityFilter } from './rag.constants';
import { RAG_CONFLICTING_SKELETON_MARGIN } from './rag.constants';
import type { LocationPlaceholderMapping } from './claim-skeleton';
import type { VerifiedExperienceHit } from './verified-experience-hit';

export interface LocalRagNeighbor {
  experienceId: string;
  score: number;
  claimSkeleton?: unknown;
}

export interface LocalResolutionQuery {
  contextRepresentation: string;
  locationPlaceholders: LocationPlaceholderMapping;
  allowlist: LocationAllowlist;
  unresolvedMentionCount: number;
  locationMentionCount: number;
  currentMessageText: string;
  currentRawMessageId: string | null;
  deterministicHints: ResolvedClaim[];
  mentionedModels: string[];
  sourceWeight: number;
  sourceNamespace?: string | null;
  sourceEmojiTokens?: string[];
  sourceEmojiSignature?: string;
  sourceEmojiScopeRequired?: boolean;
  excludeExperienceId?: string;
  excludeMessageUnderstandingRunId?: string;
}

/** What the gate decided; everything but retrieval and run metadata. */
export interface LocalResolutionDecision {
  decision: RagShadowGateDecision;
  claims: ResolvedClaim[];
  reasons: string[];
  neighbors: LocalRagNeighbor[];
  skeletonConsensus: unknown;
  conflictingSkeletonMargin: number | null;
  messageClass: MessageClass | null;
  messageDecision: MessageDecision | null;
  /** Which resolvers actually ran (diagnostics; never affects the decision). */
  branchesRun: { actionable: boolean; nonActionable: boolean };
  /** Neighbours removed by the integrity filter (diagnostics only). */
  integrity: NeighbourIntegrityDiagnostics;
}

/**
 * Diagnostic-only overrides for the offline what-if eval. Live resolution and
 * shadow evaluation never pass one, so they always use the runtime policy.
 */
export interface LocalResolutionPolicy {
  emojiScope?: EmojiScopeMode;
  /** false only in what-if: unresolved geography does not block. */
  unresolvedFragmentsBlock?: boolean;
}

type Diagnostics = Pick<
  LocalResolutionDecision,
  | 'neighbors'
  | 'skeletonConsensus'
  | 'conflictingSkeletonMargin'
  | 'branchesRun'
  | 'integrity'
>;

/**
 * The single Local RAG decision shared by live resolution, shadow evaluation
 * and the offline eval. Pure: no database, embeddings, metrics or clock, so the
 * same query, retrieved hits and gate config always give the same result.
 *
 * `hits` are the retrieved VERIFIED neighbours, best first, limited to the
 * gate's candidate window by the retrieval (pgvector live, in-memory offline).
 * The core drops neighbours failing integrity validation and lets the first
 * Top-K valid ones decide.
 */
export function evaluateLocalResolution(input: {
  query: LocalResolutionQuery;
  hits: VerifiedExperienceHit[];
  gate: RagGateConfig;
  /** Versions the current retrieval accepts; checked again per neighbour. */
  expectedVersions: RagCompatibilityFilter;
  policy?: LocalResolutionPolicy;
}): LocalResolutionDecision {
  const { query, gate } = input;
  const scoped = applySourceEmojiScope({
    hits: input.hits,
    sourceNamespace: query.sourceNamespace ?? null,
    sourceEmojiSignature: query.sourceEmojiSignature ?? '',
    sourceEmojiTokens: query.sourceEmojiTokens,
    emojiPresent: query.sourceEmojiScopeRequired === true,
    mode: input.policy?.emojiScope,
  });
  // Integrity before consensus: fatal neighbours are dropped from the bounded
  // candidate window in score order, then the first topK valid ones vote.
  const filtered = filterValidNeighbours({
    hits: scoped.hits.slice(0, gate.candidateLimit),
    retrievedCount: input.hits.length,
    topK: gate.topK,
    candidateLimit: gate.candidateLimit,
    expectedVersions: input.expectedVersions,
  });
  const neighbors = filtered.hits.map((hit) => ({
    experienceId: hit.experienceId,
    score: hit.score,
    claimSkeleton: hit.claimSkeleton,
  }));
  // Shared blockers stop both branches before either resolver runs: ambiguous
  // geography or an out-of-scope emoji context is neither resolved nor ignored.
  const shared = [
    ...sharedGeographyBlockers(query, input.policy),
    ...scoped.reasons,
  ];
  if (shared.length > 0) {
    return rejected(unique(shared), {
      neighbors,
      skeletonConsensus: [],
      conflictingSkeletonMargin: null,
      branchesRun: { actionable: false, nonActionable: false },
      integrity: filtered.integrity,
    });
  }
  const actionable = actionableBranch(query, gate, filtered, neighbors);
  if ('decision' in actionable) {
    return actionable;
  }
  // Reached whenever the actionable branch did not accept, including when it
  // had no target.
  const ignored = resolveNonActionableFromVerifiedNeighbors({
    hits: filtered.hits,
    ignoreSimilarityThreshold: gate.ignoreSimilarityThreshold,
    conflictSimilarityThreshold: gate.similarityThreshold,
    minVerifiedNeighbors: gate.ignoreMinVerifiedNeighbors,
    minClassAgreement: gate.ignoreMinClassAgreement,
  });
  if (ignored.ok) {
    return {
      decision: RagShadowGateDecision.ACCEPTED_NON_ACTIONABLE,
      claims: [],
      reasons: [],
      ...actionable.diagnostics,
      messageClass: ignored.messageClass,
      messageDecision: MessageDecision.NON_ACTIONABLE,
    };
  }
  return rejected(
    unique([...actionable.reasons, ...ignored.reasons]),
    actionable.diagnostics,
  );
}

function sharedGeographyBlockers(
  query: LocalResolutionQuery,
  policy: LocalResolutionPolicy | undefined,
): string[] {
  if (policy?.unresolvedFragmentsBlock === false) {
    return [];
  }
  return unresolvedLocationBlockers({
    unresolvedMentionCount: query.unresolvedMentionCount,
    unresolvedPlaceholders: mappingHasUnresolvedPlaceholder(
      query.locationPlaceholders,
    ),
  });
}

type FilteredNeighbours = ReturnType<typeof filterValidNeighbours>;

/** The actionable branch did not accept: why, and its diagnostics. */
interface ActionableFallthrough {
  reasons: string[];
  diagnostics: Diagnostics;
}

/**
 * Runs the actionable resolver and the claim gate. Returns the accepted
 * decision, or the reasons it did not accept so the non-actionable branch can
 * run next.
 */
function actionableBranch(
  query: LocalResolutionQuery,
  gate: RagGateConfig,
  filtered: FilteredNeighbours,
  neighbors: LocalRagNeighbor[],
): LocalResolutionDecision | ActionableFallthrough {
  // Blocks the actionable branch only: no place to put a claim.
  const targetMissing = actionableTargetMissing({
    locationPlaceholders: query.locationPlaceholders,
    defaultRegionId: query.allowlist.defaultRegionId,
  });
  if (targetMissing) {
    return {
      reasons: [ACTIONABLE_TARGET_MISSING],
      diagnostics: {
        neighbors,
        skeletonConsensus: [],
        conflictingSkeletonMargin: null,
        branchesRun: { actionable: false, nonActionable: true },
        integrity: filtered.integrity,
      },
    };
  }
  const resolved = resolveFromVerifiedNeighbors({
    hits: filtered.hits,
    queryPlaceholders: query.locationPlaceholders,
    allowlist: query.allowlist,
    similarityThreshold: gate.similarityThreshold,
    minVerifiedNeighbors: gate.minVerifiedNeighbors,
    minSkeletonAgreement: gate.minSkeletonAgreement,
    conflictingMargin: RAG_CONFLICTING_SKELETON_MARGIN,
    currentMessageText: query.currentMessageText,
    currentRawMessageId: query.currentRawMessageId,
    deterministicHints: query.deterministicHints,
    mentionedModels: query.mentionedModels,
    sourceWeight: query.sourceWeight,
    // Every valid hit of the window may veto a parent; consensus stays Top-K.
    geoConflictCandidates: filtered.conflictCandidates,
  });
  const diagnostics: Diagnostics = {
    neighbors,
    skeletonConsensus: resolved.skeletonGroups,
    conflictingSkeletonMargin: resolved.conflictingSkeletonMargin,
    branchesRun: { actionable: true, nonActionable: true },
    integrity: filtered.integrity,
  };
  if (!resolved.ok) {
    return { reasons: resolved.reasons, diagnostics };
  }
  const validation = validateGateClaims(resolved.claims, query.allowlist);
  if (validation.ok && validation.claims.length > 0) {
    return {
      decision: RagShadowGateDecision.ACCEPTED_ACTIONABLE,
      claims: validation.claims,
      reasons: [],
      ...diagnostics,
      branchesRun: { actionable: true, nonActionable: false },
      messageClass: validation.claims.some(
        (claim) => claim.kind === SignalKind.THREAT,
      )
        ? MessageClass.THREAT
        : MessageClass.INFO,
      messageDecision: MessageDecision.ACTIONABLE,
    };
  }
  return { reasons: validation.reasons, diagnostics };
}

function rejected(
  reasons: string[],
  diagnostics: Diagnostics,
): LocalResolutionDecision {
  return {
    decision: RagShadowGateDecision.REJECTED,
    claims: [],
    reasons,
    ...diagnostics,
    messageClass: null,
    messageDecision: null,
  };
}
