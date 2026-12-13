// Gasless Relayer Circuit Breaker (Netflix Hystrix pattern for Pharos 0x53 Sponsors)
// Automatically trips OPEN when rolling revert rate exceeds threshold to prevent vault drainage.

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerOptions {
  windowSize?: number;
  maxRevertRate?: number;
  cooldownMs?: number;
  minSamples?: number;
}

export interface CircuitSnapshot {
  state: CircuitState;
  windowSamples: number;
  revertsInWindow: number;
  revertRate: number;
  openedAt: number | null;
  tripReason: string | null;
}

export class GaslessCircuitBreaker {
  private readonly windowSize: number;
  private readonly maxRevertRate: number;
  private readonly cooldownMs: number;
  private readonly minSamples: number;
  private readonly outcomes: boolean[] = []; // true = success, false = revert/failure
  private state: CircuitState = 'CLOSED';
  private openedAt: number | null = null;
  private tripReason: string | null = null;

  constructor(options: CircuitBreakerOptions = {}) {
    this.windowSize = options.windowSize ?? 10;
    this.maxRevertRate = options.maxRevertRate ?? 0.3;
    this.cooldownMs = options.cooldownMs ?? 60_000;
    this.minSamples = options.minSamples ?? 4;
  }

  canExecute(now = Date.now()): { allowed: boolean; state: CircuitState; reason?: string } {
    if (this.state === 'OPEN' && this.openedAt !== null) {
      if (now - this.openedAt >= this.cooldownMs) {
        this.state = 'HALF_OPEN';
        return { allowed: true, state: 'HALF_OPEN' };
      }
      return {
        allowed: false,
        state: 'OPEN',
        reason: this.tripReason ?? 'Circuit breaker is OPEN due to elevated revert rate.',
      };
    }
    return { allowed: true, state: this.state };
  }

  recordOutcome(succeeded: boolean, now = Date.now()): CircuitSnapshot {
    this.outcomes.push(succeeded);
    if (this.outcomes.length > this.windowSize) {
      this.outcomes.shift();
    }

    if (this.state === 'HALF_OPEN') {
      if (succeeded) {
        this.reset();
      } else {
        this.trip('Probe transaction failed while HALF_OPEN.', now);
      }
      return this.getSnapshot();
    }

    const reverts = this.outcomes.filter((ok) => !ok).length;
    const rate = this.outcomes.length > 0 ? reverts / this.outcomes.length : 0;

    if (this.outcomes.length >= this.minSamples && rate > this.maxRevertRate) {
      this.trip(
        `Rolling revert rate ${(rate * 100).toFixed(1)}% exceeded ${(this.maxRevertRate * 100).toFixed(0)}% threshold (${reverts}/${this.outcomes.length}).`,
        now
      );
    }

    return this.getSnapshot();
  }

  trip(reason: string, now = Date.now()): void {
    this.state = 'OPEN';
    this.openedAt = now;
    this.tripReason = reason;
  }

  reset(): void {
    this.state = 'CLOSED';
    this.openedAt = null;
    this.tripReason = null;
    this.outcomes.length = 0;
  }

  getSnapshot(): CircuitSnapshot {
    const reverts = this.outcomes.filter((ok) => !ok).length;
    const rate = this.outcomes.length > 0 ? reverts / this.outcomes.length : 0;
    return {
      state: this.state,
      windowSamples: this.outcomes.length,
      revertsInWindow: reverts,
      revertRate: rate,
      openedAt: this.openedAt,
      tripReason: this.tripReason,
    };
  }
}
