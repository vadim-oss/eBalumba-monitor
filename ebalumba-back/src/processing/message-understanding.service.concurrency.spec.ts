import {
  ClaimContextRelation,
  ClaimLocationSource,
  LocationMentionRole,
  SignalKind,
  ThreatAction,
  ThreatType,
  UnderstandingRunStatus,
} from '../common/enums';
import { AppConfig } from '../common/config/app-config.service';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { MessageUnderstandingRun } from './entities/message-understanding-run.entity';
import { MessageUnderstandingService } from './message-understanding.service';
import { ProcessingState } from './state/processing-state';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';

function rawMessage(): RawMessage {
  return {
    id: 'raw-1',
    sourceId: 'source-1',
    externalMessageId: 'ctx-001',
    text: 'High winds toward Port Aldin',
    publishedAt: new Date('2026-09-15T10:00:00.000Z'),
  } as RawMessage;
}

function persistableClaim(): ResolvedClaim {
  return {
    index: 0,
    kind: SignalKind.THREAT,
    action: ThreatAction.START,
    threatType: ThreatType.STORM_WIND,
    locationMention: {
      text: 'port aldin',
      start: 18,
      end: 28,
      role: LocationMentionRole.TARGET,
    },
    location: {
      countryId: null,
      stateId: 'state-1',
      communityId: 'community-1',
      settlementId: null,
    },
    evidenceText: 'High winds toward Port Aldin',
    locationConfidence: 0.9,
    threatConfidence: 0.88,
    relationConfidence: 0.9,
    totalConfidence: 0.8,
    reasoningSummary: 'rule',
    movementDirection: null,
    locationSource: ClaimLocationSource.CURRENT,
    contextRelation: ClaimContextRelation.NONE,
    mentionedModels: [],
  };
}

describe('MessageUnderstandingService concurrency', () => {
  it('serializes two overlapping recordFromState calls into one current run', async () => {
    const rows: MessageUnderstandingRun[] = [];
    let seq = 0;
    const lockOrder: string[] = [];
    const advisoryLocks = new Map<
      string,
      { held: boolean; waiters: Array<() => void> }
    >();
    let firstHold: (() => void) | null = null;
    const firstHolding = new Promise<void>((resolve) => {
      firstHold = resolve;
    });

    async function acquire(key: string): Promise<void> {
      let lock = advisoryLocks.get(key);
      if (!lock) {
        lock = { held: false, waiters: [] };
        advisoryLocks.set(key, lock);
      }
      if (lock.held) {
        lockOrder.push('wait');
        await new Promise<void>((resolve) => lock.waiters.push(resolve));
      }
      lock.held = true;
      lockOrder.push('acquired');
    }

    function release(key: string): void {
      const lock = advisoryLocks.get(key);
      if (!lock?.held) {
        return;
      }
      lock.held = false;
      lock.waiters.shift()?.();
    }

    const dataSource = {
      transaction: async <T>(
        work: (manager: {
          getRepository: () => unknown;
          query: (sql: string, params?: unknown[]) => Promise<unknown>;
        }) => Promise<T>,
      ) => {
        const held: string[] = [];
        const working: MessageUnderstandingRun[] = [];
        let seqLocal = seq;
        let snapshotTaken = false;
        const takeSnapshot = () => {
          if (snapshotTaken) {
            return;
          }
          snapshotTaken = true;
          working.push(...rows.map((row) => ({ ...row })));
          seqLocal = seq;
        };
        const repo = {
          create: (value: Partial<MessageUnderstandingRun>) => ({ ...value }),
          save: async (value: MessageUnderstandingRun) => {
            takeSnapshot();
            if (!value.id) {
              seqLocal += 1;
              value.id = `run-${seqLocal}`;
              value.createdAt = new Date();
              working.push(value);
              return value;
            }
            const index = working.findIndex((row) => row.id === value.id);
            if (index >= 0) {
              working[index] = value;
              return value;
            }
            if (!value.createdAt) {
              value.createdAt = new Date();
            }
            working.push(value);
            return value;
          },
          findOne: async (opts: {
            where: { rawMessageId: string; supersededAt?: unknown };
          }) => {
            takeSnapshot();
            return (
              working.find(
                (row) =>
                  row.rawMessageId === opts.where.rawMessageId &&
                  row.supersededAt == null,
              ) ?? null
            );
          },
        };
        try {
          const result = await work({
            getRepository: () => repo,
            query: async (sql: string, params?: unknown[]) => {
              if (sql.includes('pg_advisory_xact_lock')) {
                const key = typeof params?.[0] === 'string' ? params[0] : '';
                held.push(key);
                await acquire(key);
                takeSnapshot();
                firstHold?.();
                firstHold = null;
                await new Promise((resolve) => setImmediate(resolve));
              }
              return [];
            },
          });
          rows.splice(0, rows.length, ...working);
          seq = seqLocal;
          return result;
        } finally {
          for (const key of [...held].reverse()) {
            release(key);
          }
        }
      },
    };

    const service = new MessageUnderstandingService(
      {
        findOne: async (opts: { where: { rawMessageId: string } }) =>
          rows.find(
            (row) =>
              row.rawMessageId === opts.where.rawMessageId &&
              row.supersededAt == null,
          ) ?? null,
      } as never,
      { ai: { provider: () => 'gemini', model: () => 'flash' } } as AppConfig,
      dataSource as never,
    );

    const firstState = new ProcessingState(rawMessage());
    const secondState = new ProcessingState(rawMessage());
    secondState.claims.resolved = [persistableClaim()];

    const first = service.recordFromState(firstState, {
      status: UnderstandingRunStatus.MISSING_REPLY_CONTEXT,
      durationMs: 4,
    });
    await firstHolding;
    const second = service.recordFromState(secondState, {
      status: UnderstandingRunStatus.COMPLETED,
      durationMs: 7,
    });
    await Promise.all([first, second]);

    expect(lockOrder).toEqual(['acquired', 'wait', 'acquired']);
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => row.supersededAt == null)).toHaveLength(1);
    const current = rows.find((row) => row.supersededAt == null);
    const previous = rows.find((row) => row.supersededAt != null);
    expect(previous?.id).toBeDefined();
    expect(current?.previousRunId).toBe(previous?.id);
    expect(previous?.supersededByRunId).toBe(current?.id);
  });

  it('leaves the previous run current when the replacement transaction rolls back', async () => {
    const rows: MessageUnderstandingRun[] = [];
    let seq = 0;
    let failNext = false;
    const dataSource = {
      transaction: async <T>(
        work: (manager: {
          getRepository: () => unknown;
          query: () => Promise<unknown>;
        }) => Promise<T>,
      ) => {
        const working = rows.map((row) => ({ ...row }));
        let seqLocal = seq;
        const repo = {
          create: (value: Partial<MessageUnderstandingRun>) => ({ ...value }),
          save: async (value: MessageUnderstandingRun) => {
            if (failNext && !value.supersededAt) {
              failNext = false;
              throw new Error('insert failed');
            }
            if (!value.id) {
              seqLocal += 1;
              value.id = `run-${seqLocal}`;
              value.createdAt = new Date();
              working.push(value);
              return value;
            }
            const index = working.findIndex((row) => row.id === value.id);
            if (index >= 0) {
              working[index] = value;
              return value;
            }
            if (!value.createdAt) {
              value.createdAt = new Date();
            }
            working.push(value);
            return value;
          },
          findOne: async (opts: { where: { rawMessageId: string } }) =>
            working.find(
              (row) =>
                row.rawMessageId === opts.where.rawMessageId &&
                row.supersededAt == null,
            ) ?? null,
        };
        const result = await work({
          getRepository: () => repo,
          query: async () => [],
        });
        rows.splice(0, rows.length, ...working);
        seq = seqLocal;
        return result;
      },
    };
    const service = new MessageUnderstandingService(
      {
        findOne: async (opts: { where: { rawMessageId: string } }) =>
          rows.find(
            (row) =>
              row.rawMessageId === opts.where.rawMessageId &&
              row.supersededAt == null,
          ) ?? null,
      } as never,
      { ai: { provider: () => 'gemini', model: () => 'flash' } } as AppConfig,
      dataSource as never,
    );
    const state = new ProcessingState(rawMessage());
    const first = await service.recordFromState(state, {
      status: UnderstandingRunStatus.COMPLETED,
      durationMs: 3,
    });
    failNext = true;
    await expect(
      service.recordFromState(state, {
        status: UnderstandingRunStatus.COMPLETED,
        durationMs: 4,
      }),
    ).rejects.toThrow('insert failed');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(first.id);
    expect(rows[0]?.supersededAt).toBeNull();
  });
});
