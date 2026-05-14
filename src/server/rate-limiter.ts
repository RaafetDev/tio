/**
 * Token-bucket rate limiter per IP and per socket
 * Prevents abuse without external dependencies (Redis, etc.)
 */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; last: number }>();

  constructor(
    private ratePerSecond = 20,
    private burst = 100
  ) {}

  check(key: string): boolean {
    const now = Date.now();
    let b = this.buckets.get(key);
    if (!b) {
      b = { tokens: this.burst, last: now };
      this.buckets.set(key, b);
    }
    const elapsedMs = now - b.last;
    b.tokens = Math.min(
      this.burst,
      b.tokens + (elapsedMs / 1000) * this.ratePerSecond
    );
    b.last = now;

    if (b.tokens >= 1) {
      b.tokens -= 1;
      return true;
    }
    return false;
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }
}
