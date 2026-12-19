/**
 * Small in-memory limiter for failed logins / 登录失败限制.
 * Counts failures per key inside a sliding window and blocks the key once
 * the limit is reached. Memory only: the counters reset when the server
 * restarts, which is acceptable for a single-instance deployment.
 */
type Bucket = { failures: number[]; blockedUntil: number }

export class FailureLimiter {
  private buckets = new Map<string, Bucket>()

  constructor(
    private readonly maxFailures: number,
    private readonly windowMs: number,
    private readonly blockMs: number
  ) {}

  /** Seconds the key must still wait, or 0 when it may try again. */
  retryAfter(key: string, now = Date.now()): number {
    const bucket = this.buckets.get(key)
    if (!bucket || bucket.blockedUntil <= now) return 0
    return Math.ceil((bucket.blockedUntil - now) / 1000)
  }

  fail(key: string, now = Date.now()): void {
    const bucket = this.buckets.get(key) ?? { failures: [], blockedUntil: 0 }
    bucket.failures = bucket.failures.filter((time) => now - time < this.windowMs)
    bucket.failures.push(now)
    if (bucket.failures.length >= this.maxFailures) {
      bucket.blockedUntil = now + this.blockMs
      bucket.failures = []
    }
    this.buckets.set(key, bucket)
    if (this.buckets.size > 10000) this.prune(now)
  }

  reset(key: string): void {
    this.buckets.delete(key)
  }

  private prune(now: number): void {
    for (const [key, bucket] of this.buckets) {
      const recent = bucket.failures.some((time) => now - time < this.windowMs)
      if (!recent && bucket.blockedUntil <= now) this.buckets.delete(key)
    }
  }
}

const MINUTE = 60 * 1000

// 5 wrong passwords for one account in 15 minutes -> account locked 15 minutes
export const loginUserLimiter = new FailureLimiter(5, 15 * MINUTE, 15 * MINUTE)
// 30 wrong passwords from one IP in 15 minutes -> IP blocked 15 minutes
export const loginIpLimiter = new FailureLimiter(30, 15 * MINUTE, 15 * MINUTE)
