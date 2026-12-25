import type { RawMessage } from '../../ingestion/entities/raw-message.entity';

/**
 * In-memory stand-in for the `RawMessage` repository methods `ThreatGraph`
 * uses: `save` echoes the entity, `update` reports one affected row and
 * `findOne` returns `stored` (or nothing, so the caller keeps its copy).
 */
export function rawMessageRepositoryMock(stored?: RawMessage) {
  return {
    save: jest.fn(async (value: RawMessage) => value),
    update: jest.fn(async () => ({ affected: 1 })),
    findOne: jest.fn(async () => stored ?? null),
  };
}
