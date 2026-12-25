import { SignalKind, UnderstandingDownstreamStage } from '../common/enums';
import type { RawMessage } from '../ingestion/entities/raw-message.entity';
import type { InfoEvent } from '../threat/entities/info-event.entity';
import type { Signal } from '../threat/entities/signal.entity';
import type { ThreatEvent } from '../threat/entities/threat-event.entity';
import {
  DownstreamPipelineError,
  DownstreamPublisher,
  downstreamFailureStage,
} from './downstream-publisher';
import { ProcessingState } from './state/processing-state';

function stateFor(runId: string | null = 'run-1'): ProcessingState {
  const state = new ProcessingState({
    id: 'raw-1',
    text: 'High winds toward Port Aldin',
    sourceId: 'source-1',
  } as RawMessage);
  state.message.runId = runId;
  return state;
}

function signal(
  id: string,
  kind: SignalKind,
  retractedAt: Date | null = null,
): Signal {
  return { id, kind, retractedAt } as Signal;
}

function harness(
  overrides: {
    persisted?: Signal[];
    stored?: Signal[];
    aggregate?: jest.Mock;
    infoAggregate?: jest.Mock;
    publishThreatUpdated?: jest.Mock;
    persistFromState?: jest.Mock;
    unknownTerms?: { recordFromState: jest.Mock };
  } = {},
) {
  const persistFromState =
    overrides.persistFromState ??
    jest.fn(async (state: ProcessingState) => {
      state.decision.signals = overrides.persisted ?? [];
      return overrides.persisted ?? [];
    });
  const findByRawMessageId = jest.fn(async () => overrides.stored ?? []);
  const aggregate =
    overrides.aggregate ??
    jest.fn(async (s: Signal) => [
      { event: { id: `event-${s.id}` } as ThreatEvent, created: true },
    ]);
  const infoAggregate =
    overrides.infoAggregate ??
    jest.fn(async (s: Signal) => [
      { event: { id: `info-${s.id}` } as InfoEvent, created: true },
    ]);
  const sse = {
    publishThreatUpdated: overrides.publishThreatUpdated ?? jest.fn(),
    publishInfoUpdated: jest.fn(),
  };
  const recordDownstreamFailure = jest.fn(async () => undefined);
  const logger = { log: jest.fn(), error: jest.fn() };
  const publisher = new DownstreamPublisher(
    { persistFromState, findByRawMessageId } as never,
    { aggregate } as never,
    { aggregate: infoAggregate } as never,
    sse as never,
    { recordDownstreamFailure } as never,
    (overrides.unknownTerms ?? { recordFromState: jest.fn() }) as never,
  );
  Object.assign(publisher, { logger });
  return {
    publisher,
    persistFromState,
    aggregate,
    infoAggregate,
    sse,
    recordDownstreamFailure,
    logger,
  };
}

describe('DownstreamPublisher', () => {
  it('persists signals, aggregates each by kind and announces changed events', async () => {
    const unknownTerms = { recordFromState: jest.fn() };
    const h = harness({
      persisted: [
        signal('s1', SignalKind.THREAT),
        signal('s2', SignalKind.INFO),
      ],
      unknownTerms,
    });
    const state = stateFor();

    await h.publisher.publish(state);

    expect(h.persistFromState).toHaveBeenCalledWith(state);
    expect(h.aggregate).toHaveBeenCalledTimes(1);
    expect(h.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 's1' }),
    );
    expect(h.infoAggregate).toHaveBeenCalledTimes(1);
    expect(h.infoAggregate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 's2' }),
    );
    expect(h.sse.publishThreatUpdated).toHaveBeenCalledWith({
      id: 'event-s1',
    });
    expect(h.sse.publishInfoUpdated).toHaveBeenCalledWith({ id: 'info-s2' });
    expect(state.decision.threatEvents.map((event) => event.id)).toEqual([
      'event-s1',
    ]);
    expect(unknownTerms.recordFromState).toHaveBeenCalledWith(state);
  });

  it('tags a persist failure with SIGNAL_PERSIST', async () => {
    const h = harness({
      persistFromState: jest.fn(async () => {
        throw new Error('db down');
      }),
    });

    const error = await h.publisher
      .publish(stateFor())
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DownstreamPipelineError);
    expect(downstreamFailureStage(error)).toBe(
      UnderstandingDownstreamStage.SIGNAL_PERSIST,
    );
    expect(h.aggregate).not.toHaveBeenCalled();
  });

  it('tags an aggregation failure with AGGREGATION', async () => {
    const h = harness({
      persisted: [signal('s1', SignalKind.THREAT)],
      aggregate: jest.fn(async () => {
        throw new Error('aggregation down');
      }),
    });

    const error = await h.publisher
      .publish(stateFor())
      .catch((e: unknown) => e);

    expect(downstreamFailureStage(error)).toBe(
      UnderstandingDownstreamStage.AGGREGATION,
    );
    expect((error as Error).message).toBe('aggregation down');
  });

  it('records an SSE failure on the run without failing the publication', async () => {
    const h = harness({
      persisted: [signal('s1', SignalKind.THREAT)],
      publishThreatUpdated: jest.fn(async () => {
        throw new Error('sse down');
      }),
    });

    await expect(h.publisher.publish(stateFor())).resolves.toBeUndefined();

    expect(h.recordDownstreamFailure).toHaveBeenCalledWith(
      'run-1',
      UnderstandingDownstreamStage.SSE,
      expect.any(Error),
    );
    expect(h.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('pipeline_downstream_noncritical_failed'),
    );
  });

  it('keeps an SSE failure non-critical when recording it on the run fails too', async () => {
    const h = harness({
      persisted: [signal('s1', SignalKind.THREAT)],
      publishThreatUpdated: jest.fn(async () => {
        throw new Error('sse down');
      }),
    });
    h.recordDownstreamFailure.mockRejectedValueOnce(new Error('db down'));

    await expect(h.publisher.publish(stateFor())).resolves.toBeUndefined();

    expect(h.recordDownstreamFailure).toHaveBeenCalledTimes(1);
    expect(h.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('pipeline_downstream_failure_record_failed'),
    );
  });

  it('records the unknown terms of a published run', async () => {
    const recordFromState = jest.fn(async () => undefined);
    const h = harness({ unknownTerms: { recordFromState } });
    const state = stateFor();

    await h.publisher.publish(state);

    expect(recordFromState).toHaveBeenCalledWith(state);
    expect(h.recordDownstreamFailure).not.toHaveBeenCalled();
  });

  it('resumes from live stored signals without persisting them again', async () => {
    const recordFromState = jest.fn(async () => undefined);
    const h = harness({
      stored: [
        signal('s1', SignalKind.THREAT),
        signal('s-old', SignalKind.THREAT, new Date()),
      ],
      unknownTerms: { recordFromState },
    });
    const state = stateFor();

    await h.publisher.resume(state);

    expect(h.persistFromState).not.toHaveBeenCalled();
    expect(state.decision.signals.map((s) => s.id)).toEqual(['s1']);
    expect(h.aggregate).toHaveBeenCalledTimes(1);
    expect(recordFromState).toHaveBeenCalledWith(state);
  });

  it('resumes by persisting when every stored signal was retracted', async () => {
    const h = harness({
      stored: [signal('s-old', SignalKind.THREAT, new Date())],
      persisted: [signal('s2', SignalKind.THREAT)],
    });

    await h.publisher.resume(stateFor());

    expect(h.persistFromState).toHaveBeenCalledTimes(1);
    expect(h.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({ id: 's2' }),
    );
  });

  it('treats an untagged error as a persist failure', () => {
    expect(downstreamFailureStage(new Error('x'))).toBe(
      UnderstandingDownstreamStage.SIGNAL_PERSIST,
    );
  });
});
