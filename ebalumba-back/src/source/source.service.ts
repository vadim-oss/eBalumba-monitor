import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SourceType } from '../common/enums';
import { Source } from './entities/source.entity';

/**
 * Lets a numeric cursor only move forward. The stored value is compared as a
 * number when it is one; an absent or non-numeric stored value is replaced.
 * Evaluated inside one UPDATE, so concurrent deliveries cannot interleave a
 * read with a write.
 */
export const CURSOR_ADVANCES_CONDITION =
  "CASE WHEN last_external_message_id ~ '^[0-9]{1,18}$' THEN CAST(last_external_message_id AS bigint) < :next ELSE TRUE END";

@Injectable()
export class SourceService {
  constructor(
    @InjectRepository(Source)
    private readonly sources: Repository<Source>,
  ) {}

  findById(id: string): Promise<Source | null> {
    return this.sources.findOne({ where: { id } });
  }

  /** Looks a source up by its type and external id (unique together). */
  findByExternalId(
    type: SourceType,
    externalId: string,
  ): Promise<Source | null> {
    return this.sources.findOne({ where: { type, externalId } });
  }

  findEnabled(): Promise<Source[]> {
    return this.sources.find({ where: { enabled: true } });
  }

  /**
   * Stores the last seen external message id. Only a positive numeric id
   * moves the cursor, and never backwards (a late delivery of an older
   * message keeps the newer cursor); any other id leaves the cursor as is.
   */
  async rememberCursor(
    id: string,
    lastExternalMessageId: string,
  ): Promise<void> {
    if (!/^[0-9]{1,18}$/.test(lastExternalMessageId)) {
      return;
    }
    const next = Number(lastExternalMessageId);
    if (!Number.isSafeInteger(next) || next <= 0) {
      return;
    }

    await this.sources
      .createQueryBuilder()
      .update(Source)
      .set({ lastExternalMessageId })
      .where('id = :id', { id })
      .andWhere(CURSOR_ADVANCES_CONDITION, { next })
      .execute();
  }
}
