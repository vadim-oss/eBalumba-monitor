import { RagQualityStatus } from '../common/enums';
import type { RagExperience } from './entities/rag-experience.entity';
import type { DatasetQualityUpdate } from './rag-experience.promotion.repository';

/**
 * Applies the label and split of one dataset row to its experience and
 * reports the quality transition. Quality itself is assigned by the caller:
 * promotion is validated for every promoted row together, and every other
 * quality change goes through the repository's guarded helper.
 */
export function applyDatasetQualityUpdate(
  row: RagExperience,
  update: DatasetQualityUpdate,
):
  | 'skipped-retracted'
  | {
      changed: boolean;
      promotes: boolean;
      demotes: boolean;
      nonVerifiedChange: boolean;
    } {
  const promotes =
    update.qualityStatus === RagQualityStatus.VERIFIED &&
    row.qualityStatus !== RagQualityStatus.VERIFIED;
  // Same rule as assignVerifiedLocked, applied as a skip: an immutable
  // dataset revision keeps labelling the row VERIFIED after a later
  // retraction, so refusing would block every re-import of that
  // revision; the skip is reported instead.
  if (promotes && row.retractedAt) {
    return 'skipped-retracted';
  }
  const qualityChanged = row.qualityStatus !== update.qualityStatus;
  const splitChanged = row.datasetSplit !== update.datasetSplit;
  const labelChanged = applyMessageLabel(row, update);
  const nonVerifiedChange = qualityChanged && !promotes;
  const demotes =
    nonVerifiedChange && row.qualityStatus === RagQualityStatus.VERIFIED;
  if (splitChanged) {
    row.datasetSplit = update.datasetSplit;
  }
  return {
    changed: qualityChanged || splitChanged || labelChanged,
    promotes,
    demotes,
    nonVerifiedChange,
  };
}

/** Copies the message-level label the dataset row sets; true when it changed. */
function applyMessageLabel(
  row: RagExperience,
  update: DatasetQualityUpdate,
): boolean {
  const decisionChanged =
    update.messageDecision !== undefined &&
    row.messageDecision !== update.messageDecision;
  const classChanged =
    update.messageClass !== undefined &&
    row.messageClass !== update.messageClass;
  if (decisionChanged) {
    row.messageDecision = update.messageDecision ?? null;
  }
  if (classChanged) {
    row.messageClass = update.messageClass ?? null;
  }
  return decisionChanged || classChanged;
}
