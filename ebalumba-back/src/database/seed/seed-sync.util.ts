import type { ObjectLiteral, Repository } from 'typeorm';

/** Saves `rows` in statements of at most `batchSize` rows. */
export async function saveInBatches<T extends ObjectLiteral>(
  repository: Repository<T>,
  rows: T[],
  batchSize: number,
): Promise<void> {
  for (let index = 0; index < rows.length; index += batchSize) {
    await repository.save(rows.slice(index, index + batchSize), {
      chunk: batchSize,
    });
  }
}
