import { datasetText } from './dataset-value';
import { RagDatasetQuality } from '../../common/enums';
import {
  RAG_INTEGRITY_MESSAGE_LEVEL_REASONS,
  type RagIntegrityFatalReason,
  type RagIntegrityMode,
} from '../rag-experience-integrity';
import {
  IntegrityReportBuilder,
  type RagIntegrityReport,
} from '../verified-promotion-policy';
import { RAG_DATASET_SPLIT_CORPUS } from '../rag.constants';
import {
  messageLevelLabelViolation,
  type MessageLevelLabelError,
  type MessageLevelLabelViolation,
} from './message-level-label';

/**
 * Dataset files carry no skeleton/schema version and their embedding metadata
 * is checked separately (`assertEmbeddingMetadata`), so a dataset row is
 * checked for structure only. Promotion to VERIFIED re-validates stored rows
 * in COMPATIBILITY_REQUIRED mode.
 */
const DATASET_INTEGRITY_MODE: RagIntegrityMode = {
  mode: 'STRUCTURAL_ONLY',
};

/** A reviewed VERIFIED_CORPUS row: the one kind a dataset load promotes to VERIFIED. */
export function isVerifiedImportRow(
  row: Record<string, unknown>,
  manifestReviewed: boolean,
): boolean {
  if (manifestReviewed !== true) {
    return false;
  }
  if (row.reviewed !== true) {
    return false;
  }
  if (row.quality !== RagDatasetQuality.VERIFIED) {
    return false;
  }
  return datasetText(row.split) === RAG_DATASET_SPLIT_CORPUS;
}

/** Reviewed GOLDEN rows are eval answers: never retrieved, still structural. */
function isReviewedGoldenRow(row: Record<string, unknown>): boolean {
  return (
    row.reviewed === true && row.quality === RagDatasetQuality.GOLDEN_HOLDOUT
  );
}

/**
 * The rows of a reviewed dataset whose structure is checked: reviewed
 * VERIFIED corpus rows and reviewed GOLDEN rows.
 */
export function datasetRowNeedsIntegrityCheck(
  row: Record<string, unknown>,
): boolean {
  return isVerifiedImportRow(row, true) || isReviewedGoldenRow(row);
}

/** What the gate found for one row. */
export interface DatasetRowInspection {
  verified: boolean;
  golden: boolean;
  messageLevel: MessageLevelLabelViolation | null;
  /** Structural fatal reasons (message-level codes excluded, see above). */
  fatalReasons: RagIntegrityFatalReason[];
}

/** Integrity violations take precedence over message-level ones. */
export type DatasetValidationStatus =
  'VALID' | 'INTEGRITY_VIOLATIONS' | 'MESSAGE_LEVEL_VIOLATIONS';

export interface DatasetValidationReport {
  status: DatasetValidationStatus;
  integrity: RagIntegrityReport;
  messageLevel: MessageLevelLabelError['violations'];
}

/**
 * Collects integrity and message-level violations of one pass over a dataset,
 * so both kinds are reported together.
 */
export class DatasetValidationGate {
  // Message-level codes belong to the MessageLevelLabelError check, so a
  // label-only problem has one error and is not reported twice.
  private readonly integrity = new IntegrityReportBuilder(
    DATASET_INTEGRITY_MODE,
    RAG_INTEGRITY_MESSAGE_LEVEL_REASONS,
  );
  private readonly messageLevel: MessageLevelLabelError['violations'] = [];

  checkIntegrity(
    id: string,
    row: Record<string, unknown>,
  ): RagIntegrityFatalReason[] {
    const rejected = this.integrity.add(id, {
      resolvedClaims: row.resolvedClaims,
      claimSkeleton: row.claimSkeleton,
      locationPlaceholders: row.locationPlaceholders,
      messageDecision: row.messageDecision,
      messageClass: row.messageClass,
    });
    return rejected?.fatalReasons ?? [];
  }

  addMessageLevel(
    violation: MessageLevelLabelError['violations'][number],
  ): void {
    this.messageLevel.push(violation);
  }

  /**
   * The message-level label of a reviewed VERIFIED row and the structure of
   * every row `datasetRowNeedsIntegrityCheck` selects.
   */
  inspectRow(row: Record<string, unknown>): DatasetRowInspection {
    const id = String(row.id);
    const verified = isVerifiedImportRow(row, true);
    const golden = isReviewedGoldenRow(row);
    let messageLevel: MessageLevelLabelViolation | null = null;
    if (verified) {
      messageLevel = messageLevelLabelViolation(row);
      if (messageLevel) {
        this.addMessageLevel({ id, reason: messageLevel });
      }
    }
    const fatalReasons = datasetRowNeedsIntegrityCheck(row)
      ? this.checkIntegrity(id, row)
      : [];
    return { verified, golden, messageLevel, fatalReasons };
  }

  report(): DatasetValidationReport {
    const integrity = this.integrity.build();
    return {
      status:
        integrity.rejected.length > 0
          ? 'INTEGRITY_VIOLATIONS'
          : this.messageLevel.length > 0
            ? 'MESSAGE_LEVEL_VIOLATIONS'
            : 'VALID',
      integrity,
      messageLevel: [...this.messageLevel],
    };
  }
}

export function countReasons(
  violations: MessageLevelLabelError['violations'],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of violations) {
    counts[item.reason] = (counts[item.reason] ?? 0) + 1;
  }
  return counts;
}
