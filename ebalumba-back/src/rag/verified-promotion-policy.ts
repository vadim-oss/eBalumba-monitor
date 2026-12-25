import type { RagExperience } from './entities/rag-experience.entity';
import {
  validateRagExperienceIntegrity,
  type RagExperienceIntegrityInput,
  type RagExperienceIntegrityResult,
  type RagIntegrityFatalReason,
  type RagIntegrityMode,
  type RagIntegrityWarning,
} from './rag-experience-integrity';

/** Rows listed in an integrity error; the rest are only counted. */
export const RAG_INTEGRITY_MAX_REPORTED_ROWS = 50;

/** Reported when dataset sync refuses to re-promote a retracted experience. */
export const RETRACTED_NOT_REPROMOTED = 'RETRACTED_NOT_REPROMOTED';

export type RagIntegrityOperation = 'dataset-import-sync';

export interface RagIntegrityRejection extends Pick<
  RagExperienceIntegrityResult,
  | 'fatalReasons'
  | 'warnings'
  | 'diagnostics'
  | 'diagnosticsTotal'
  | 'diagnosticsTruncated'
> {
  /** Experience id, or dataset row id when a dataset file is checked. */
  id: string;
}

export interface RagIntegrityReport {
  checked: number;
  /** Every rejected row, in input order. */
  rejected: RagIntegrityRejection[];
  fatalCounts: Partial<Record<RagIntegrityFatalReason, number>>;
  warningCounts: Partial<Record<RagIntegrityWarning, number>>;
}

/**
 * A promotion to VERIFIED refused because at least one row failed integrity
 * validation. Carries codes and bounded structural diagnostics only, never
 * message text. `operation` names the refused operation.
 */
export class RagIntegrityViolationError extends Error {
  readonly code = 'RAG_INTEGRITY_VIOLATION';
  readonly rejected: RagIntegrityRejection[];
  readonly totalRejected: number;
  readonly fatalCounts: RagIntegrityReport['fatalCounts'];

  constructor(
    readonly operation: string,
    report: Pick<RagIntegrityReport, 'rejected' | 'fatalCounts'> & {
      /** When `rejected` is already a bounded excerpt. */
      totalRejected?: number;
    },
  ) {
    const totalRejected = report.totalRejected ?? report.rejected.length;
    super(integrityErrorMessage(operation, report, totalRejected));
    this.name = 'RagIntegrityViolationError';
    this.rejected = report.rejected.slice(0, RAG_INTEGRITY_MAX_REPORTED_ROWS);
    this.totalRejected = totalRejected;
    this.fatalCounts = report.fatalCounts;
  }
}

/**
 * Lifecycle policy, not integrity: a retracted experience never becomes
 * VERIFIED again, whatever its content. A corrected example comes back as a
 * new dataset revision (a new experience), never by reviving the old row.
 */
export class RagRetractedPromotionError extends Error {
  readonly code = RETRACTED_NOT_REPROMOTED;
  readonly experienceIds: string[];
  readonly totalRetracted: number;

  constructor(
    readonly operation: RagIntegrityOperation,
    experienceIds: string[],
  ) {
    super(
      `${operation} refused: ${experienceIds.length} retracted experience(s) cannot be promoted to VERIFIED again (${RETRACTED_NOT_REPROMOTED}); first: ${experienceIds
        .slice(0, 10)
        .join(', ')}. Nothing was written.`,
    );
    this.name = 'RagRetractedPromotionError';
    this.experienceIds = experienceIds.slice(
      0,
      RAG_INTEGRITY_MAX_REPORTED_ROWS,
    );
    this.totalRetracted = experienceIds.length;
  }
}

/** Validates every entry; pure, so a caller can check all rows before writing. */
export function collectIntegrityReport(
  entries: Array<{ id: string; input: RagExperienceIntegrityInput }>,
  mode: RagIntegrityMode,
): RagIntegrityReport {
  const builder = new IntegrityReportBuilder(mode);
  for (const entry of entries) {
    builder.add(entry.id, entry.input);
  }
  return builder.build();
}

/** Streams rows into a report without keeping the rows themselves. */
export class IntegrityReportBuilder {
  private readonly report: RagIntegrityReport = {
    checked: 0,
    rejected: [],
    fatalCounts: {},
    warningCounts: {},
  };

  constructor(
    private readonly mode: RagIntegrityMode,
    /** Codes another check of the same command already owns and reports. */
    private readonly reportedElsewhere: readonly RagIntegrityFatalReason[] = [],
  ) {}

  /** Returns the rejection recorded for this row, or null when it passes. */
  add(
    id: string,
    input: RagExperienceIntegrityInput,
  ): RagIntegrityRejection | null {
    const report = this.report;
    report.checked += 1;
    const result = validateRagExperienceIntegrity(input, this.mode);
    for (const code of result.warnings) {
      report.warningCounts[code] = (report.warningCounts[code] ?? 0) + 1;
    }
    const fatalReasons = result.fatalReasons.filter(
      (code) => !this.reportedElsewhere.includes(code),
    );
    if (fatalReasons.length === 0) {
      return null;
    }
    for (const code of fatalReasons) {
      report.fatalCounts[code] = (report.fatalCounts[code] ?? 0) + 1;
    }
    const rejection: RagIntegrityRejection = {
      id,
      fatalReasons,
      warnings: result.warnings,
      diagnostics: result.diagnostics,
      diagnosticsTotal: result.diagnosticsTotal,
      diagnosticsTruncated: result.diagnosticsTruncated,
    };
    report.rejected.push(rejection);
    return rejection;
  }

  build(): RagIntegrityReport {
    return this.report;
  }
}

/** Stored representation and version metadata of an experience row. */
export function integrityInputOfExperience(
  row: RagExperience,
): RagExperienceIntegrityInput {
  return {
    resolvedClaims: row.resolvedClaims,
    claimSkeleton: row.claimSkeleton,
    locationPlaceholders: row.locationPlaceholders,
    messageDecision: row.messageDecision,
    messageClass: row.messageClass,
    versions: {
      embeddingModel: row.embeddingModel,
      embeddingDimensions: row.embeddingDimensions,
      embeddingVersion: row.embeddingVersion,
      canonicalizerVersion: row.canonicalizerVersion,
      contextRepresentationVersion: row.contextRepresentationVersion,
      skeletonVersion: row.skeletonVersion,
      schemaVersion: row.schemaVersion,
    },
  };
}

function integrityErrorMessage(
  operation: string,
  report: Pick<RagIntegrityReport, 'rejected' | 'fatalCounts'>,
  totalRejected: number,
): string {
  const first = report.rejected
    .slice(0, 10)
    .map((row) => `${row.id}=${row.fatalReasons.join('|')}`)
    .join(', ');
  return `${operation} refused: ${totalRejected} row(s) failed RAG integrity validation ${JSON.stringify(report.fatalCounts)}; first: ${first}. Nothing was written.`;
}
