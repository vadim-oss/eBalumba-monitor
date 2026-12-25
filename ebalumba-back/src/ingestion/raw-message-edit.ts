import { QueryFailedError } from 'typeorm';
import { ProcessingStatus } from '../common/enums';
import {
  clearContractAudit,
  stripContractFieldsFromPayload,
} from '../processing/contracts/trusted-input-contract';
import { RawIncomingMessage } from '../source/interfaces/raw-incoming-message.interface';
import { RawMessage } from './entities/raw-message.entity';

/**
 * How a delivery of an already stored source message compares to the stored
 * row, and the field updates each kind of edit applies to that row.
 */

/**
 * The stored row was edited later than the incoming version. An undated
 * delivery flagged `repostIsEdit` is a new edit made at receive time, so it is
 * never older.
 */
export function isOlderVersion(
  existing: RawMessage,
  incoming: RawIncomingMessage,
): boolean {
  if (!existing.editedAt) {
    return false;
  }
  if (!incoming.editedAt) {
    return incoming.repostIsEdit !== true;
  }
  return incoming.editedAt < existing.editedAt;
}

export function replyTargetChanged(
  existing: RawMessage,
  incoming: RawIncomingMessage,
): boolean {
  if (incoming.replyToExternalMessageId === undefined) {
    return false;
  }
  return (
    (existing.replyToExternalMessageId ?? null) !==
    incoming.replyToExternalMessageId
  );
}

export function shouldReprocessEdit(
  existing: RawMessage,
  incoming: RawIncomingMessage,
): boolean {
  if (existing.processingStatus === ProcessingStatus.SKIPPED) {
    return false;
  }
  // Claims depend on text and reply parent. A metadata-only update must not
  // close and reopen threats just because Telegram supplied a different editDate.
  if (existing.text.trim() !== incoming.text.trim()) {
    return true;
  }
  return replyTargetChanged(existing, incoming);
}

/** Copies a new payload or edit time onto the row; false when nothing changed. */
export function applyMetadataOnlyEdit(
  existing: RawMessage,
  incoming: RawIncomingMessage,
): boolean {
  let changed = false;
  if (incoming.rawPayload !== undefined) {
    existing.rawPayload = stripContractFieldsFromPayload(incoming.rawPayload);
    changed = true;
  }
  if (incoming.editedAt) {
    existing.editedAt = incoming.editedAt;
    changed = true;
  } else if (incoming.repostIsEdit && existing.editedAt) {
    existing.editedAt = new Date();
    changed = true;
  }
  if (!changed) {
    return false;
  }
  existing.receivedAt = new Date();
  return true;
}

/** New text and reply target of a semantic edit; the contract audit is reset. */
export function applySemanticEditFields(
  existing: RawMessage,
  message: RawIncomingMessage,
): void {
  existing.text = message.text;
  existing.editedAt = message.editedAt ?? new Date();
  existing.receivedAt = new Date();
  existing.rawPayload =
    message.rawPayload !== undefined
      ? stripContractFieldsFromPayload(message.rawPayload)
      : existing.rawPayload;
  clearContractAudit(existing);
  if (message.replyToExternalMessageId !== undefined) {
    existing.replyToExternalMessageId = message.replyToExternalMessageId;
  }
}

/** New text of an edit that only added or changed the channel signature. */
export function applySignatureEditFields(
  existing: RawMessage,
  message: RawIncomingMessage,
): void {
  existing.text = message.text;
  existing.editedAt = message.editedAt ?? existing.editedAt ?? new Date();
  existing.receivedAt = new Date();
  if (message.rawPayload !== undefined) {
    existing.rawPayload = stripContractFieldsFromPayload(message.rawPayload);
  }
}

/** Marks the stored row of a source message deleted at the source. */
export function applyDeletion(
  existing: RawMessage,
  message: RawIncomingMessage,
): void {
  existing.processingStatus = ProcessingStatus.SKIPPED;
  existing.editedAt = existing.editedAt ?? new Date();
  existing.rawPayload =
    message.rawPayload !== undefined
      ? stripContractFieldsFromPayload(message.rawPayload)
      : existing.rawPayload;
}

export function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

export function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof QueryFailedError &&
    (error.driverError as { code?: string } | undefined)?.code === '23505'
  );
}
