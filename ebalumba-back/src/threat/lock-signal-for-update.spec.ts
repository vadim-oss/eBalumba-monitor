import { EntityManager } from 'typeorm';
import { lockSignalForUpdate } from './lock-signal-for-update';
import { Signal } from './entities/signal.entity';

describe('lockSignalForUpdate', () => {
  it('locks only the signal row with an inner join to rawMessage', async () => {
    const calls: {
      joins: string[];
      lock?: { mode: string; tables?: string[] };
    } = { joins: [] };
    const qb = {
      innerJoinAndSelect(relation: string) {
        calls.joins.push(relation);
        return qb;
      },
      leftJoinAndSelect() {
        calls.joins.push('left');
        return qb;
      },
      setLock(mode: string, _version?: unknown, tables?: string[]) {
        calls.lock = { mode, tables };
        return qb;
      },
      where() {
        return qb;
      },
      getOne: async () => ({ id: 'signal-1' }),
    };
    const manager = {
      createQueryBuilder(entity: unknown, alias: string) {
        expect(entity).toBe(Signal);
        expect(alias).toBe('signal');
        return qb;
      },
    } as unknown as EntityManager;

    await expect(lockSignalForUpdate(manager, 'signal-1')).resolves.toEqual({
      id: 'signal-1',
    });
    expect(calls.joins).toEqual(['signal.rawMessage']);
    expect(calls.lock).toEqual({
      mode: 'pessimistic_write',
      tables: ['signal'],
    });
  });
});
