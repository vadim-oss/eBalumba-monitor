import { In, type Repository } from 'typeorm';
import { RawMessage } from '../ingestion/entities/raw-message.entity';

/**
 * Loads complete `RawMessage` entities for ids returned by a raw SQL query, in
 * the order of `ids`, with one query. Ids without a row (deleted since the query) are left
 * out. Reprocessing needs the full row (retry bookkeeping, ingest origin, raw
 * payload), which the reply-context SQL does not select.
 */
export async function loadRawMessagesInOrder(
  rawMessages: Repository<RawMessage>,
  ids: readonly string[],
): Promise<RawMessage[]> {
  if (ids.length === 0) {
    return [];
  }
  const found = await rawMessages.find({ where: { id: In([...ids]) } });
  const byId = new Map(found.map((message) => [message.id, message]));
  return ids.flatMap((id) => {
    const message = byId.get(id);
    return message ? [message] : [];
  });
}
