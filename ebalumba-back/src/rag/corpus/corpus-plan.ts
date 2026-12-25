import { createHash } from 'crypto';
import type { DeepPartial } from 'typeorm';
import { CLAIM_LINKING_SCHEMA_VERSION } from '../../ai/schemas/claim-linking.schema';
import type { ResolvedClaim } from '../../ai/schemas/resolved-claim.schema';
import { ProcessingPath, UnderstandingRunStatus } from '../../common/enums';
import { stableSerialize } from '../../common/logging/stable-serialize';
import type { MessageUnderstandingRun } from '../../processing/entities/message-understanding-run.entity';
import {
  currentMessageSnapshot,
  extractionSnapshot,
} from '../../processing/message-understanding.service';
import { PROCESSING_PIPELINE_VERSION } from '../../processing/pipeline-version';
import {
  directReplyRawMessageId,
  replyContextChainSnapshot,
} from '../../processing/reply-context-chain';
import type { ProcessingState } from '../../processing/state/processing-state';
import { validateRagExperienceIntegrity } from '../rag-experience-integrity';
import { asRecord } from '../rag-snapshot-fields';
import type { RagTextCanonicalizer } from '../rag-text-canonicalizer';
import {
  RAG_CONTEXT_REPRESENTATION_VERSION,
  type RagCompatibilityFilter,
} from '../rag.constants';
import {
  canonicalContextOfRun,
  type RunCanonicalContext,
} from '../run-canonical-context';
import { CORPUS_LABEL_REASONING, resolveCorpusLabel } from './corpus-label';
import { corpusSplitProblems } from './corpus-split';
import type {
  CorpusSourceProfile,
  CorpusUnderstanding,
} from './corpus-understanding';
import { corpusRawMessageId } from './corpus-sources';
import {
  parseLabeledMessages,
  type CorpusRowProblem,
  type LabeledMessage,
} from './labeled-message';

/** Everything a plan reads besides the file: the seeded world and the code versions. */
export interface CorpusPlanContext {
  datasetVersion: string;
  understanding: CorpusUnderstanding;
  canonicalizer: RagTextCanonicalizer;
  /** Stored region id of a seed region code; null when unknown. */
  regionIdOf: (code: string) => string | null;
  /** Seeded sources by external id. */
  sources: ReadonlyMap<string, CorpusSourceProfile>;
  /** Stored source id the dataset messages of a seeded source live under. */
  datasetSourceIdOf: (sourceExternalId: string) => string;
  expectedVersions: RagCompatibilityFilter;
  embeddingProvider: string;
}

export type LabeledRow = LabeledMessage & { line: number };

/** The run a labeled row is stored as (no id: the bootstrap assigns it). */
export type CorpusRunFields = DeepPartial<MessageUnderstandingRun> &
  Pick<
    MessageUnderstandingRun,
    | 'currentMessageSnapshot'
    | 'extractionSnapshot'
    | 'replyContextSnapshot'
    | 'resolvedClaims'
  >;

export interface PlannedCorpusRow {
  row: LabeledRow;
  rawMessageId: string;
  datasetSourceId: string;
  normalizedText: string;
  textHash: string;
  run: CorpusRunFields;
  canonical: RunCanonicalContext;
  /** Changes whenever the stored run or experience would change. */
  fingerprint: string;
  integrityWarnings: string[];
}

export interface CorpusPlan {
  rows: PlannedCorpusRow[];
  problems: CorpusRowProblem[];
}

/**
 * Validates a labeled-message file and computes, without writing anything,
 * the run and experience every row becomes: schema, seeded sources and region
 * codes, reply order, the computed holdout split, the deterministic
 * understanding of the text, the reviewed label linked against it, and the
 * integrity of the resulting experience. Any problem leaves the plan with
 * `problems`; the bootstrap writes only a plan without them.
 */
export async function planCorpus(
  text: string,
  ctx: CorpusPlanContext,
): Promise<CorpusPlan> {
  const parsed = parseLabeledMessages(text);
  const problems = [...parsed.problems];
  const staticProblems = rowReferenceProblems(parsed.rows, ctx);
  problems.push(...staticProblems, ...corpusSplitProblems(parsed.rows));
  const refused = new Set(staticProblems.map((problem) => problem.id));
  const rows: PlannedCorpusRow[] = [];
  for (const row of parsed.rows) {
    if (refused.has(row.id)) {
      continue;
    }
    const planned = await planRow(row, ctx);
    if ('reasons' in planned) {
      for (const reason of planned.reasons) {
        problems.push({ line: row.line, id: row.id, reason });
      }
      continue;
    }
    rows.push(planned);
  }
  return { rows, problems };
}

/** Sources, region codes and reply references every row must satisfy. */
function rowReferenceProblems(
  rows: readonly LabeledRow[],
  ctx: CorpusPlanContext,
): CorpusRowProblem[] {
  const problems: CorpusRowProblem[] = [];
  const earlier = new Map<string, LabeledRow>();
  for (const row of rows) {
    const problem = (reason: string) =>
      problems.push({ line: row.line, id: row.id, reason });
    if (!ctx.sources.has(row.sourceExternalId)) {
      problem(`unknown_source: ${row.sourceExternalId}`);
    }
    for (const claim of row.label.claims) {
      if (!ctx.regionIdOf(claim.region)) {
        problem(`unknown_region: ${claim.region}`);
      }
    }
    if (row.replyTo) {
      const parent = earlier.get(row.replyTo);
      if (!parent) {
        problem(`reply_parent_not_before_row: ${row.replyTo}`);
      } else if (parent.sourceExternalId !== row.sourceExternalId) {
        problem('reply_parent_from_other_source');
      }
    }
    earlier.set(row.id, row);
  }
  return problems;
}

async function planRow(
  row: LabeledRow,
  ctx: CorpusPlanContext,
): Promise<PlannedCorpusRow | { reasons: string[] }> {
  const source = ctx.sources.get(row.sourceExternalId);
  if (!source) {
    return { reasons: [`unknown_source: ${row.sourceExternalId}`] };
  }
  const datasetSourceId = ctx.datasetSourceIdOf(row.sourceExternalId);
  const rawMessageId = corpusRawMessageId(ctx.datasetVersion, row.id);
  const state = await ctx.understanding.understand({
    rawMessageId,
    datasetSourceId,
    externalMessageId: row.id,
    replyToExternalMessageId: row.replyTo,
    text: row.text,
    publishedAt: new Date(row.publishedAt),
    source,
  });
  const label = resolveCorpusLabel({
    label: row.label,
    text: row.text,
    state,
    regionIdOf: ctx.regionIdOf,
  });
  if (!label.ok) {
    return { reasons: label.reasons.map((reason) => `label: ${reason}`) };
  }
  const run = runFieldsOf(row, state, label.claims, ctx.datasetVersion);
  const canonical = canonicalContextOfRun(ctx.canonicalizer, run);
  // Structure only: capture stamps the running code's versions, so a version
  // check here would compare the expected versions with themselves. The
  // promotion re-validates the stored row in COMPATIBILITY_REQUIRED mode.
  const integrity = validateRagExperienceIntegrity(
    {
      resolvedClaims: label.claims,
      claimSkeleton: canonical.context.claimSkeleton,
      locationPlaceholders: canonical.context.locationPlaceholders,
      messageDecision: row.label.messageDecision,
      messageClass: row.label.messageClass,
    },
    { mode: 'STRUCTURAL_ONLY' },
  );
  if (!integrity.validForRetrieval) {
    return {
      reasons: integrity.fatalReasons.map((reason) => `integrity: ${reason}`),
    };
  }
  return {
    row,
    rawMessageId,
    datasetSourceId,
    normalizedText: state.normalization.text,
    textHash: state.normalization.textHash,
    run,
    canonical,
    fingerprint: fingerprintOf(run, canonical, ctx),
    integrityWarnings: integrity.warnings,
  };
}

function runFieldsOf(
  row: LabeledRow,
  state: ProcessingState,
  claims: ResolvedClaim[],
  datasetVersion: string,
): CorpusRunFields {
  return {
    rawMessageId: state.message.raw.id,
    replyRawMessageId: directReplyRawMessageId(state.reply.chain),
    status: UnderstandingRunStatus.COMPLETED,
    processingPath: ProcessingPath.DETERMINISTIC,
    pipelineVersion: PROCESSING_PIPELINE_VERSION,
    schemaVersion: CLAIM_LINKING_SCHEMA_VERSION,
    currentMessageSnapshot: {
      ...asRecord(currentMessageSnapshot(state)),
      datasetVersion,
      datasetRowId: row.id,
      ...(row.family ? { family: row.family, familyRole: row.familyRole } : {}),
    },
    replyContextSnapshot: replyContextChainSnapshot(state.reply.chain, {
      truncated: state.reply.truncated,
      stopReason: state.reply.stopReason,
      missingAncestor: state.reply.missingAncestor,
    }),
    extractionSnapshot: extractionSnapshot(state),
    resolvedClaims: claims,
    rejectedClaims: [],
    claimsNeedLlm: false,
    claimsLinkReason: CORPUS_LABEL_REASONING,
    messageDecision: row.label.messageDecision,
    messageClass: row.label.messageClass,
    decisionConfidence: 1,
    unknownMentions: state.extraction.unknownMentions,
    sourceIsOfficial: state.message.sourceIsOfficial,
    durationMs: 0,
  };
}

function fingerprintOf(
  run: CorpusRunFields,
  canonical: RunCanonicalContext,
  ctx: CorpusPlanContext,
): string {
  const serializedRun: unknown = JSON.parse(JSON.stringify(run));
  return createHash('sha256')
    .update(
      stableSerialize({
        run: serializedRun,
        contextRepresentation: canonical.context.contextRepresentation,
        versions: ctx.expectedVersions,
        contextRepresentationVersion: RAG_CONTEXT_REPRESENTATION_VERSION,
        embeddingProvider: ctx.embeddingProvider,
      }),
    )
    .digest('hex');
}
