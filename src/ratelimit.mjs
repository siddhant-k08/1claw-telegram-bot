// Per-user sliding-window rate limiter, in memory.

export function createRateLimiter({ limit, windowMs, now = Date.now }) {
  const hits = new Map();
  return {
    /** Returns 0 when allowed, otherwise seconds to wait. */
    check(key) {
      const t = now();
      const recent = (hits.get(key) || []).filter((ts) => t - ts < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return Math.ceil((windowMs - (t - recent[0])) / 1000);
      }
      recent.push(t);
      hits.set(key, recent);
      return 0;
    },
  };
}
