/**
 * Timer skeleton shared by the background workers: one pass at a
 * time (a pass still running when the timer fires is not overlapped), a
 * timer that does not keep the process alive, and a stop that is final.
 * `request` asks for a pass outside the timer: it starts one at once, or,
 * while a pass runs, one more right after it.
 */
export class PeriodicWorker {
  private timer: NodeJS.Timeout | null = null;
  /** Whether a pass (or its follow-ups) is in flight. */
  private running = false;
  /** Settles when the passes in flight are done; meaningful while `running`. */
  private current: Promise<void> = Promise.resolve();
  private followUp = false;
  private stopped = false;

  constructor(private readonly pass: () => Promise<void>) {}

  /** Runs one pass unless one is in flight or the worker has stopped. */
  async run(): Promise<void> {
    if (this.running || this.stopped) {
      return;
    }
    await this.start();
  }

  /**
   * Runs a pass that starts after this call: at once when the worker is idle,
   * otherwise right after the pass in flight (several requests during one
   * pass share a single follow-up). Resolves when that pass has finished.
   */
  request(): Promise<void> {
    if (this.stopped) {
      return Promise.resolve();
    }
    if (this.running) {
      this.followUp = true;
      return this.current;
    }
    return this.start();
  }

  /** Schedules `run` every `intervalMs`; a second call is a no-op. */
  schedule(intervalMs: number): void {
    if (this.timer || this.stopped) {
      return;
    }
    this.timer = setInterval(() => {
      void this.run();
    }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private start(): Promise<void> {
    this.running = true;
    this.current = this.passes();
    return this.current;
  }

  /**
   * Runs passes until no follow-up is pending. The worker becomes idle in the
   * same synchronous step that finds no follow-up, so a `request` either sets
   * the flag before that check (and gets its pass) or finds the worker idle
   * (and starts a new pass).
   */
  private async passes(): Promise<void> {
    try {
      do {
        this.followUp = false;
        await this.pass();
      } while (this.followUp && !this.stopped);
    } finally {
      this.running = false;
    }
  }
}
