import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AppConfig } from '../common/config/app-config.service';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import {
  assembleReplyChain,
  EMPTY_REPLY_CHAIN_LOOKUP,
  type ReplyChainLookup,
  type ReplyChainSqlRow,
} from './reply-context-chain';

/**
 * One-statement ancestor walk. Relies on unique (source_id, external_message_id).
 * Cycle protection uses visited raw message ids; SKIPPED/missing hops stop the walk.
 */
export const LOAD_REPLY_CONTEXT_CHAIN_SQL = `
WITH RECURSIVE seed AS (
  SELECT
    $1::uuid AS source_id,
    $2::text AS parent_external_id
),
walk AS (
  SELECT
    parent.id,
    seed.source_id,
    COALESCE(parent.external_message_id, seed.parent_external_id) AS external_message_id,
    parent.reply_to_external_message_id,
    parent.text,
    parent.published_at,
    parent.processing_status::text AS processing_status,
    parent.text_hash,
    1 AS depth,
    CASE
      WHEN parent.id IS NOT NULL THEN ARRAY[parent.id]::uuid[]
      ELSE ARRAY[]::uuid[]
    END AS visited,
    CASE
      WHEN parent.id IS NULL THEN 'MISSING'
      WHEN parent.processing_status::text = 'SKIPPED' THEN 'SKIPPED'
      ELSE NULL
    END AS seed_stop
  FROM seed
  LEFT JOIN raw_messages AS parent
    ON parent.source_id = seed.source_id
   AND parent.external_message_id = seed.parent_external_id

  UNION ALL

  SELECT
    parent.id,
    walk.source_id,
    parent.external_message_id,
    parent.reply_to_external_message_id,
    parent.text,
    parent.published_at,
    parent.processing_status::text,
    parent.text_hash,
    walk.depth + 1,
    walk.visited || parent.id,
    NULL
  FROM walk
  INNER JOIN raw_messages AS parent
    ON parent.source_id = walk.source_id
   AND parent.external_message_id = walk.reply_to_external_message_id
  WHERE walk.seed_stop IS NULL
    AND walk.depth < $3
    AND walk.reply_to_external_message_id IS NOT NULL
    AND parent.processing_status::text <> 'SKIPPED'
    AND NOT (parent.id = ANY(walk.visited))
)
SELECT
  walk.id,
  walk.external_message_id AS "externalMessageId",
  walk.reply_to_external_message_id AS "replyToExternalMessageId",
  walk.text,
  walk.published_at AS "publishedAt",
  walk.processing_status AS "processingStatus",
  walk.text_hash AS "textHash",
  walk.depth,
  walk.seed_stop AS "seedStop",
  walk.visited,
  CASE
    WHEN walk.seed_stop IS NOT NULL THEN walk.seed_stop
    WHEN walk.reply_to_external_message_id IS NULL THEN 'ROOT'
    WHEN nxt.id IS NULL THEN 'MISSING'
    WHEN nxt.id = ANY(walk.visited) THEN 'CYCLE'
    WHEN nxt.processing_status::text = 'SKIPPED' THEN 'SKIPPED'
    WHEN walk.depth >= $3 THEN 'MAX_DEPTH'
    ELSE 'CONTINUE'
  END AS "nextStop"
FROM walk
LEFT JOIN raw_messages AS nxt
  ON nxt.source_id = walk.source_id
 AND nxt.external_message_id = walk.reply_to_external_message_id
ORDER BY walk.depth ASC
`;

@Injectable()
export class RawMessageContextService {
  constructor(
    @InjectRepository(RawMessage)
    private readonly rawMessages: Repository<RawMessage>,
    private readonly appConfig: AppConfig,
  ) {}

  async loadReplyContextChain(
    rawMessage: RawMessage,
  ): Promise<ReplyChainLookup> {
    const parentExternalId = rawMessage.replyToExternalMessageId;
    if (!parentExternalId) {
      return { ...EMPTY_REPLY_CHAIN_LOOKUP };
    }
    const maxDepth = this.appConfig.processing.replyContextMaxDepth();
    const maxChars = this.appConfig.processing.replyContextMaxChars();
    const rows: ReplyChainSqlRow[] = await this.rawMessages.query(
      LOAD_REPLY_CONTEXT_CHAIN_SQL,
      [rawMessage.sourceId, parentExternalId, maxDepth],
    );
    return assembleReplyChain(rows, { maxDepth, maxChars });
  }
}
