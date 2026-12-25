import { SseSessionStats } from './sse-session-stats';

describe('SseSessionStats', () => {
  it('tracks active sessions and reconnects per window until close', () => {
    const stats = new SseSessionStats();
    const fresh = stats.open({ reconnect: false });
    const reconnect = stats.open({ reconnect: true });

    expect(stats.consume(1)).toEqual(
      expect.objectContaining({
        active: 2,
        opened: 2,
        fresh: 1,
        reconnects: 1,
        closed: 0,
      }),
    );

    stats.close(fresh, 'client_disconnect');
    stats.close(reconnect, 'error');
    stats.close(reconnect, 'complete');

    const snapshot = stats.consume(60_000);
    expect(snapshot).toEqual(
      expect.objectContaining({
        event: 'sse_sessions',
        active: 0,
        opened: 0,
        fresh: 0,
        reconnects: 0,
        closed: 2,
        clientDisconnects: 1,
        errors: 1,
        completed: 0,
      }),
    );
    expect(stats.consume(60_000)).toEqual(
      expect.objectContaining({ active: 0, opened: 0, closed: 0 }),
    );
  });
});
