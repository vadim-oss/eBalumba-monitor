import { ReplyContextLifecycleService } from '../../../processing/reply-context-lifecycle.service';
import { BackgroundWorker } from '../bootstrap-phase';
import { formatWorkersSummary, WorkersPhase } from './workers.phase';

function worker(
  workerName: string,
  enabled: boolean,
  calls: string[],
): BackgroundWorker {
  return {
    workerName,
    start: () => {
      calls.push(workerName);
      return Promise.resolve(enabled);
    },
  };
}

describe('WorkersPhase', () => {
  it('reconciles reply contexts before starting the workers in order', async () => {
    const calls: string[] = [];
    const replyContexts = {
      reconcileOnStartup: jest.fn(() => {
        calls.push('reply-reconcile');
        return Promise.resolve({
          pending: { reprocessed: 0, skipped: 0 },
          missingAncestor: { reprocessed: 0, skipped: 0 },
        });
      }),
    };
    const phase = new WorkersPhase(
      replyContexts as unknown as ReplyContextLifecycleService,
      [
        worker('threat-expiration', true, calls),
        worker('official-all-clear', false, calls),
        worker('failed-message-retry', true, calls),
      ],
    );

    const summary = await phase.run();

    expect(calls).toEqual([
      'reply-reconcile',
      'threat-expiration',
      'official-all-clear',
      'failed-message-retry',
    ]);
    expect(summary).toBe(
      'Background workers started: threat-expiration, failed-message-retry (disabled: official-all-clear)',
    );
  });
});

describe('formatWorkersSummary', () => {
  it('omits the disabled list when every worker started', () => {
    expect(formatWorkersSummary(['a', 'b'], [])).toBe(
      'Background workers started: a, b',
    );
  });

  it('says none when configuration disabled every worker', () => {
    expect(formatWorkersSummary([], ['a'])).toBe(
      'Background workers started: none (disabled: a)',
    );
  });
});
