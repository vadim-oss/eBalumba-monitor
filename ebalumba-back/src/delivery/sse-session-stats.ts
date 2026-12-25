export const SSE_STATS_INTERVAL_MS = 5 * 60 * 1000;

export type SseCloseReason = 'client_disconnect' | 'error' | 'complete';

export interface SseTrackedSession {
  readonly id: number;
  readonly startedAt: number;
  readonly reconnect: boolean;
  closed: boolean;
}

export interface SseSessionSnapshot {
  event: 'sse_sessions';
  intervalMs: number;
  active: number;
  oldestActiveAgeMs: number | null;
  opened: number;
  fresh: number;
  reconnects: number;
  closed: number;
  clientDisconnects: number;
  errors: number;
  completed: number;
  closedDurationMs: {
    count: number;
    min: number | null;
    max: number | null;
    avg: number | null;
  };
}

interface WindowCounters {
  opened: number;
  fresh: number;
  reconnects: number;
  closed: number;
  clientDisconnects: number;
  errors: number;
  completed: number;
  durationCount: number;
  durationSum: number;
  durationMin: number | null;
  durationMax: number | null;
}

export class SseSessionStats {
  private nextId = 1;
  private readonly activeSessions = new Map<number, SseTrackedSession>();
  private window = emptyWindow();

  open(input: { reconnect: boolean }): SseTrackedSession {
    const session: SseTrackedSession = {
      id: this.nextId++,
      startedAt: Date.now(),
      reconnect: input.reconnect,
      closed: false,
    };
    this.activeSessions.set(session.id, session);
    this.window.opened += 1;
    if (input.reconnect) {
      this.window.reconnects += 1;
    } else {
      this.window.fresh += 1;
    }
    return session;
  }

  close(session: SseTrackedSession, reason: SseCloseReason): void {
    if (session.closed) {
      return;
    }
    session.closed = true;
    this.activeSessions.delete(session.id);
    this.recordDuration(Date.now() - session.startedAt);
    this.window.closed += 1;
    if (reason === 'client_disconnect') {
      this.window.clientDisconnects += 1;
      return;
    }
    if (reason === 'error') {
      this.window.errors += 1;
      return;
    }
    this.window.completed += 1;
  }

  consume(intervalMs: number): SseSessionSnapshot {
    const snapshot = this.toSnapshot(intervalMs);
    this.window = emptyWindow();
    return snapshot;
  }

  private recordDuration(durationMs: number): void {
    this.window.durationCount += 1;
    this.window.durationSum += durationMs;
    this.window.durationMin =
      this.window.durationMin === null
        ? durationMs
        : Math.min(this.window.durationMin, durationMs);
    this.window.durationMax =
      this.window.durationMax === null
        ? durationMs
        : Math.max(this.window.durationMax, durationMs);
  }

  private toSnapshot(intervalMs: number): SseSessionSnapshot {
    const now = Date.now();
    let oldestActiveAgeMs: number | null = null;
    for (const session of this.activeSessions.values()) {
      const age = now - session.startedAt;
      if (oldestActiveAgeMs === null || age > oldestActiveAgeMs) {
        oldestActiveAgeMs = age;
      }
    }
    const { durationCount, durationSum, durationMin, durationMax } =
      this.window;
    return {
      event: 'sse_sessions',
      intervalMs,
      active: this.activeSessions.size,
      oldestActiveAgeMs,
      opened: this.window.opened,
      fresh: this.window.fresh,
      reconnects: this.window.reconnects,
      closed: this.window.closed,
      clientDisconnects: this.window.clientDisconnects,
      errors: this.window.errors,
      completed: this.window.completed,
      closedDurationMs: {
        count: durationCount,
        min: durationMin,
        max: durationMax,
        avg:
          durationCount === 0 ? null : Math.round(durationSum / durationCount),
      },
    };
  }
}

function emptyWindow(): WindowCounters {
  return {
    opened: 0,
    fresh: 0,
    reconnects: 0,
    closed: 0,
    clientDisconnects: 0,
    errors: 0,
    completed: 0,
    durationCount: 0,
    durationSum: 0,
    durationMin: null,
    durationMax: null,
  };
}
