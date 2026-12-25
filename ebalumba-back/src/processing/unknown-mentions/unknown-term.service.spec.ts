import {
  MessageClass,
  MessageDecision,
  ThreatType,
  UnknownSemanticRole,
} from '../../common/enums';
import { UnknownTermService } from './unknown-term.service';
import { ProcessingState } from '../state/processing-state';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';

type QueryCall = { sql: string; params: unknown[] };

describe('UnknownTermService', () => {
  function mentionState(runId: string, withMention = true): ProcessingState {
    const state = new ProcessingState({
      id: 'raw-1',
      text: 'Oakridge take shelter, Thunderhead moving toward the city',
      sourceId: 'src-1',
    } as RawMessage);
    state.message.runId = runId;
    state.decision.messageDecision = MessageDecision.ACTIONABLE;
    state.decision.messageClass = MessageClass.THREAT;
    state.llm.used = true;
    state.llm.provider = 'openai';
    state.llm.model = 'fallback-model';
    state.extraction.unknownMentions = withMention
      ? [
          {
            text: 'Thunderhead',
            normalizedText: 'thunderhead',
            start: 23,
            end: 34,
            semanticRole: UnknownSemanticRole.MODEL,
            predictedThreatType: ThreatType.STORM_WIND,
            confidence: 0.8,
            evidence: 'named storm system',
          },
        ]
      : [];
    return state;
  }

  /**
   * A service over a scripted manager: observation inserts answer from
   * `insertResults` in order, the supersede statement returns
   * `supersededTerms`.
   */
  function serviceWith(
    options: {
      insertResults?: Array<Array<{ id: string }>>;
      supersededTerms?: string[];
    } = {},
  ) {
    const insertResults = [...(options.insertResults ?? [[{ id: 'obs-1' }]])];
    const calls: QueryCall[] = [];
    const updates: Array<{ where: unknown; values: unknown }> = [];
    const manager = {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('UPDATE unknown_term_observations')) {
          return (options.supersededTerms ?? []).map((normalizedText) => ({
            normalizedText,
          }));
        }
        if (sql.includes('INSERT INTO unknown_term_observations')) {
          return insertResults.shift() ?? [];
        }
        if (sql.includes('COUNT(*)::int AS "occurrenceCount"')) {
          return [
            {
              occurrenceCount: 1,
              distinctSourceCount: 1,
              actionableCount: 1,
              nonActionableCount: 0,
            },
          ];
        }
        return [];
      }),
      getRepository: () => ({
        update: jest.fn(async (where: unknown, values: unknown) => {
          updates.push({ where, values });
        }),
      }),
    };
    const dataSource = {
      transaction: async (work: (trx: unknown) => Promise<unknown>) =>
        work(manager),
    };
    const svc = new UnknownTermService({} as never, dataSource as never);
    const sqlOf = (fragment: string) =>
      calls.filter((call) => call.sql.includes(fragment));
    return { svc, calls, updates, sqlOf };
  }

  it('is idempotent on retry of the same understanding run span', async () => {
    const { svc, sqlOf } = serviceWith({
      insertResults: [[{ id: 'obs-1' }], []],
    });
    const state = mentionState('run-1');
    await svc.recordFromState(state);
    await svc.recordFromState(state);
    const inserts = sqlOf('INSERT INTO unknown_term_observations');
    expect(inserts).toHaveLength(2);
    expect(inserts[0].sql).toContain('ON CONFLICT');
    expect(sqlOf('INSERT INTO unknown_term_candidates')).toHaveLength(1);
  });

  it('upserts the candidate in one statement on the unique normalized text', async () => {
    const { svc, sqlOf, updates } = serviceWith();
    await svc.recordFromState(mentionState('run-1'));
    const upserts = sqlOf('INSERT INTO unknown_term_candidates');
    expect(upserts).toHaveLength(1);
    expect(upserts[0].sql).toMatch(
      /ON CONFLICT \(normalized_text\) DO UPDATE SET/,
    );
    expect(upserts[0].params).toEqual([
      'thunderhead',
      'Thunderhead',
      UnknownSemanticRole.MODEL,
    ]);
    expect(updates).toHaveLength(1);
    expect(updates[0]?.where).toEqual({ normalizedText: 'thunderhead' });
    expect(updates[0]?.values).toMatchObject({ occurrenceCount: 1 });
  });

  it('credits the provider and model that answered in the evidence', async () => {
    const { svc, sqlOf } = serviceWith();
    await svc.recordFromState(mentionState('run-1'));
    const [insert] = sqlOf('INSERT INTO unknown_term_observations');
    const evidence = JSON.parse(String(insert.params[11])) as {
      provider: string;
      model: string;
    };
    expect(evidence.provider).toBe('openai');
    expect(evidence.model).toBe('fallback-model');
  });

  it('supersedes earlier observations and recounts their terms when the new run has no unknown mentions', async () => {
    const { svc, sqlOf, updates } = serviceWith({
      supersededTerms: ['thunderhead'],
    });
    await svc.recordFromState(mentionState('run-2', false));
    const supersede = sqlOf('UPDATE unknown_term_observations');
    expect(supersede).toHaveLength(1);
    expect(supersede[0].params).toEqual(['raw-1', 'run-2']);
    expect(sqlOf('INSERT INTO unknown_term_observations')).toHaveLength(0);
    expect(updates.map((update) => update.where)).toEqual([
      { normalizedText: 'thunderhead' },
    ]);
  });

  it('records nothing for a state without a run', async () => {
    const { svc, calls } = serviceWith();
    const state = mentionState('run-1');
    state.message.runId = null;
    await svc.recordFromState(state);
    expect(calls).toEqual([]);
  });
});
