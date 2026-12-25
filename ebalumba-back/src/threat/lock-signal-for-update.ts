import { EntityManager } from 'typeorm';
import { Signal } from './entities/signal.entity';

/**
 * Lock the Signal row only. Joining raw_message in the same FOR UPDATE
 * statement must not be an outer join: Postgres rejects
 * `FOR UPDATE` on the nullable side of a LEFT JOIN (SQLSTATE 0A000).
 */
export async function lockSignalForUpdate(
  manager: EntityManager,
  signalId: string,
): Promise<Signal | null> {
  return manager
    .createQueryBuilder(Signal, 'signal')
    .innerJoinAndSelect('signal.rawMessage', 'rawMessage')
    .setLock('pessimistic_write', undefined, ['signal'])
    .where('signal.id = :id', { id: signalId })
    .getOne();
}
