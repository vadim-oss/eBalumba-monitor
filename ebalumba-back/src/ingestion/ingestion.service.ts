import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RawMessage } from './entities/raw-message.entity';
import { RawIncomingMessage } from '../source/interfaces/raw-incoming-message.interface';
import {
  MessageOrigin,
  ProcessingStatus,
  SignalRetractionReason,
} from '../common/enums';
import { stripContractFieldsFromPayload } from '../processing/contracts/trusted-input-contract';
import { ThreatGraph } from '../processing/threat.graph';
import { ReplyContextLifecycleService } from '../processing/reply-context-lifecycle.service';
import { SourceService } from '../source/source.service';
import { isSignatureOnlyEdit } from './channel-signature';
import {
  applyDeletion,
  applyMetadataOnlyEdit,
  applySemanticEditFields,
  applySignatureEditFields,
  asError,
  isOlderVersion,
  isUniqueViolation,
  replyTargetChanged,
  shouldReprocessEdit,
} from './raw-message-edit';

/**
 * Entry point for every source message: stores a new message and runs it
 * through the pipeline, folds edits and deletions into the stored row and
 * keeps the source cursor.
 *
 * A text-changing edit normally retracts the message's signals and processes
 * the new text. The exception is a message that already has reply
 * descendants: its stored text is updated, but its signals stay and it is not
 * reprocessed (`semantic_edit_operationally_frozen`), because the replies
 * were understood in the context of the original text.
 */
@Injectable()
export class IngestionService {
  private readonly logger = new Logger(IngestionService.name);
  /** The last delivery in flight per source message, to chain the next one. */
  private readonly messageTails = new Map<string, Promise<unknown>>();

  constructor(
    @InjectRepository(RawMessage)
    private readonly rawMessages: Repository<RawMessage>,
    private readonly threatGraph: ThreatGraph,
    private readonly sources: SourceService,
    private readonly replyLifecycle: ReplyContextLifecycleService,
  ) {}

  /**
   * Re-runs a stored message through the pipeline as BULK (own LLM budget,
   * not limited by the freshness window).
   */
  async reprocessStored(rawMessageId: string): Promise<{
    rawMessageId: string;
    processingStatus: ProcessingStatus;
  } | null> {
    const raw = await this.rawMessages.findOne({ where: { id: rawMessageId } });
    if (!raw) {
      return null;
    }
    await this.threatGraph.reprocess(raw, SignalRetractionReason.REPROCESSED, {
      origin: MessageOrigin.BULK,
    });
    return { rawMessageId: raw.id, processingStatus: raw.processingStatus };
  }

  /**
   * A source-side edit of a stored message, stamped now: the path of an
   * edited Telegram post (signals retracted, new text processed). The edit
   * comes from the demo endpoint, so the new text is understood as BULK.
   */
  async editStored(
    rawMessageId: string,
    text: string,
  ): Promise<RawMessage | null> {
    const raw = await this.rawMessages.findOne({ where: { id: rawMessageId } });
    if (!raw) {
      return null;
    }
    return this.handleIncoming({
      sourceId: raw.sourceId,
      externalMessageId: raw.externalMessageId,
      publishedAt: raw.publishedAt,
      editedAt: new Date(),
      text,
      origin: MessageOrigin.BULK,
    });
  }

  /**
   * Deliveries of one source message run one after another, in arrival
   * order, so a new message and its edit arriving almost at once (Telegram
   * appends a channel signature in an edit) see each other's row instead of
   * both inserting it.
   */
  async handleIncoming(message: RawIncomingMessage): Promise<RawMessage> {
    const key = `${message.sourceId}:${message.externalMessageId}`;
    const previous = this.messageTails.get(key) ?? Promise.resolve();
    const current = previous
      .catch(() => undefined)
      .then(() => this.handleIncomingInOrder(message));
    this.messageTails.set(key, current);
    try {
      return await current;
    } finally {
      if (this.messageTails.get(key) === current) {
        this.messageTails.delete(key);
      }
    }
  }

  private async handleIncomingInOrder(
    message: RawIncomingMessage,
  ): Promise<RawMessage> {
    if (message.deleted) {
      return this.handleDeleted(message);
    }

    const existing = await this.findExisting(message);
    if (existing) {
      return this.handleExisting(existing, message);
    }

    const raw = this.rawMessages.create({
      sourceId: message.sourceId,
      externalMessageId: message.externalMessageId,
      replyToExternalMessageId: message.replyToExternalMessageId ?? null,
      text: message.text,
      publishedAt: message.publishedAt,
      editedAt: message.editedAt ?? null,
      receivedAt: new Date(),
      processingStatus: ProcessingStatus.PENDING,
      ingestOrigin: message.origin ?? MessageOrigin.LIVE,
      rawPayload: stripContractFieldsFromPayload(message.rawPayload ?? null),
    });
    let saved: RawMessage;
    try {
      saved = await this.rawMessages.save(raw);
    } catch (error) {
      // A concurrent delivery stored the same message first (the unique
      // (source, message) index rejected this insert).
      const stored = isUniqueViolation(error)
        ? await this.findExisting(message)
        : null;
      if (!stored) {
        throw error;
      }
      this.logger.log(
        JSON.stringify({
          event: 'message_insert_raced',
          sourceId: message.sourceId,
          externalMessageId: message.externalMessageId,
        }),
      );
      return this.handleExisting(stored, message);
    }
    this.logStored('source_message_received', saved);
    await this.afterParentPersisted(saved, () => this.threatGraph.run(saved));
    await this.rememberCursor(message);
    return saved;
  }

  private async handleExisting(
    existing: RawMessage,
    message: RawIncomingMessage,
  ): Promise<RawMessage> {
    // An older version (the original post after its edit) changes nothing.
    const stale = isOlderVersion(existing, message);
    if (!stale && shouldReprocessEdit(existing, message)) {
      if (await this.isSignatureOnlyEdit(existing, message)) {
        return this.applySignatureEdit(existing, message);
      }
      return this.handleSemanticEdit(existing, message);
    }

    if (existing.processingStatus === ProcessingStatus.FAILED) {
      if (!stale) {
        applyMetadataOnlyEdit(existing, message);
      }
      existing.receivedAt = new Date();
      const saved = await this.rawMessages.save(existing);
      this.logStored('source_message_failed_retry', saved);
      await this.afterParentPersisted(saved, () =>
        this.threatGraph.retryFailed(saved, { ignoreBackoff: true }),
      );
      await this.rememberCursor(message);
      return saved;
    }

    if (!stale && applyMetadataOnlyEdit(existing, message)) {
      const saved = await this.rawMessages.save(existing);
      this.logStored('source_message_metadata_updated', saved);
      return saved;
    }

    this.logger.log(
      JSON.stringify({
        event: stale ? 'message_older_version_ignored' : 'message_deduplicated',
        sourceId: message.sourceId,
        externalMessageId: message.externalMessageId,
      }),
    );
    return existing;
  }

  private async handleDeleted(
    message: RawIncomingMessage,
  ): Promise<RawMessage> {
    const existing = await this.findExisting(message);
    if (!existing) {
      const stub = await this.rawMessages.save(
        this.rawMessages.create({
          sourceId: message.sourceId,
          externalMessageId: message.externalMessageId,
          replyToExternalMessageId: message.replyToExternalMessageId ?? null,
          text: message.text || '',
          publishedAt: message.publishedAt,
          editedAt: new Date(),
          receivedAt: new Date(),
          processingStatus: ProcessingStatus.SKIPPED,
          rawPayload: stripContractFieldsFromPayload(
            message.rawPayload ?? { deleted: true },
          ),
        }),
      );
      this.logger.log(
        JSON.stringify({
          event: 'source_message_deleted_unknown',
          sourceId: message.sourceId,
          externalMessageId: message.externalMessageId,
        }),
      );
      await this.replyLifecycle.reprocessReplyChildren(
        stub,
        new Set([stub.id]),
      );
      return stub;
    }

    if (existing.processingStatus === ProcessingStatus.SKIPPED) {
      return existing;
    }

    applyDeletion(existing, message);
    const saved = await this.rawMessages.save(existing);
    this.logStored('source_message_deleted', saved);
    await this.afterParentPersisted(saved, () =>
      this.threatGraph.retract(saved),
    );
    return saved;
  }

  private async afterParentPersisted(
    parent: RawMessage,
    work: () => Promise<unknown>,
  ): Promise<void> {
    let workError: unknown;
    try {
      await work();
    } catch (error) {
      workError = error;
    }
    try {
      await this.replyLifecycle.reprocessReplyChildren(
        parent,
        new Set([parent.id]),
      );
    } catch (notifyError) {
      this.logger.error(
        JSON.stringify({
          event: 'reply_descendant_notify_failed',
          parentRawMessageId: parent.id,
          sourceId: parent.sourceId,
          error:
            notifyError instanceof Error
              ? notifyError.message
              : String(notifyError),
        }),
      );
      if (workError !== undefined) {
        throw asError(workError);
      }
      throw asError(notifyError);
    }
    if (workError !== undefined) {
      throw asError(workError);
    }
  }

  private async handleSemanticEdit(
    existing: RawMessage,
    message: RawIncomingMessage,
  ): Promise<RawMessage> {
    const hasDescendants =
      await this.replyLifecycle.hasReplyDescendant(existing);
    applySemanticEditFields(existing, message);
    if (hasDescendants) {
      const saved = await this.rawMessages.save(existing);
      this.logStored('semantic_edit_operationally_frozen', saved, {
        externalMessageId: saved.externalMessageId,
      });
      await this.rememberCursor(message);
      return saved;
    }
    existing.processingStatus = ProcessingStatus.PENDING;
    const saved = await this.rawMessages.save(existing);
    this.logStored('source_message_edited', saved);
    await this.afterParentPersisted(saved, () =>
      this.threatGraph.reprocess(
        saved,
        SignalRetractionReason.SOURCE_MESSAGE_EDITED,
        message.origin ? { origin: message.origin } : {},
      ),
    );
    await this.rememberCursor(message);
    return saved;
  }

  private findExisting(
    message: RawIncomingMessage,
  ): Promise<RawMessage | null> {
    return this.rawMessages.findOne({
      where: {
        sourceId: message.sourceId,
        externalMessageId: message.externalMessageId,
      },
    });
  }

  /** The edit only added or changed the channel signature. */
  private async isSignatureOnlyEdit(
    existing: RawMessage,
    message: RawIncomingMessage,
  ): Promise<boolean> {
    if (replyTargetChanged(existing, message)) {
      return false;
    }
    const source = await this.sources.findById(existing.sourceId);
    return isSignatureOnlyEdit(
      existing.text,
      message.text,
      source?.signatures ?? [],
    );
  }

  /**
   * Keeps the new text (with the signature) without reprocessing: what the
   * message says did not change, and the signature is appended at the end,
   * so the stored claim offsets stay valid.
   */
  private async applySignatureEdit(
    existing: RawMessage,
    message: RawIncomingMessage,
  ): Promise<RawMessage> {
    applySignatureEditFields(existing, message);
    const saved = await this.rawMessages.save(existing);
    this.logStored('source_message_signature_edit', saved);
    return saved;
  }

  private logStored(
    event: string,
    saved: RawMessage,
    extra: Record<string, unknown> = {},
  ): void {
    this.logger.log(
      JSON.stringify({
        event,
        rawMessageId: saved.id,
        sourceId: saved.sourceId,
        ...extra,
      }),
    );
  }

  /** Live deliveries move the source cursor; backfill commits its own. */
  private async rememberCursor(message: RawIncomingMessage): Promise<void> {
    if (message.persistCursor !== false) {
      await this.sources.rememberCursor(
        message.sourceId,
        message.externalMessageId,
      );
    }
  }
}
