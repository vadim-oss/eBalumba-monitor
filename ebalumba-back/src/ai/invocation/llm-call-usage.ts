/**
 * What the LLM requests made for one message cost. The caller creates one per
 * request and passes it as `AiInvokeParams.usage`; the batch coordinator and
 * the invocation service fill it in (the ambiguity agent fills its own), and
 * the understanding run stores the totals so pipeline insights survive a
 * restart.
 */
export class LlmCallUsage {
  /**
   * Provider requests sent for the message: primary and fallback attempts,
   * answered or not. A batched request counts once for every message in it.
   */
  calls = 0;
  /** Answers served from the AI cache instead of a provider request. */
  cacheHits = 0;
  /** Requests handed to the fallback provider. */
  fallbackUses = 0;
  /** Requests that queued for the call budget before they could be sent. */
  budgetWaits = 0;
  /** Time those requests spent queued for the call budget. */
  budgetWaitMs = 0;
  /** Largest batch a request of this message went out in; null when none was sent through the batch coordinator. */
  batchSize: number | null = null;

  recordCall(): void {
    this.calls += 1;
  }

  recordCacheHit(): void {
    this.cacheHits += 1;
  }

  recordFallback(): void {
    this.fallbackUses += 1;
  }

  recordBatch(size: number): void {
    this.batchSize = Math.max(this.batchSize ?? 0, size);
  }

  /** `waitedMs` as reported by `AiBudgetService.acquire` (0 when a slot was free). */
  recordBudgetWait(waitedMs: number): void {
    if (waitedMs > 0) {
      this.budgetWaits += 1;
      this.budgetWaitMs += waitedMs;
    }
  }
}

/**
 * The usage of one provider request made for several messages (a multi-item
 * batch envelope): every call, fallback and budget wait it records counts
 * once for each message's own usage.
 */
export class SharedLlmCallUsage extends LlmCallUsage {
  constructor(private readonly targets: LlmCallUsage[]) {
    super();
  }

  override recordCall(): void {
    super.recordCall();
    this.targets.forEach((target) => target.recordCall());
  }

  override recordCacheHit(): void {
    super.recordCacheHit();
    this.targets.forEach((target) => target.recordCacheHit());
  }

  override recordFallback(): void {
    super.recordFallback();
    this.targets.forEach((target) => target.recordFallback());
  }

  override recordBatch(size: number): void {
    super.recordBatch(size);
    this.targets.forEach((target) => target.recordBatch(size));
  }

  override recordBudgetWait(waitedMs: number): void {
    super.recordBudgetWait(waitedMs);
    this.targets.forEach((target) => target.recordBudgetWait(waitedMs));
  }
}
