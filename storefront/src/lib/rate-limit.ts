import "server-only";

/**
 * A fixed-window counter in memory: enough for one storefront process. With several
 * instances, move it to Redis so the limits are shared.
 */
const globalForLimits = globalThis as unknown as { storefrontLimits?: Map<string, { count: number; resetAt: number }> };
const buckets = (globalForLimits.storefrontLimits ??= new Map());

/** True when `key` is still under `max` hits in the current window (and counts this one). */
export function allow(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  if (buckets.size > 10_000) for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= max;
}

/** The client's address: the first X-Forwarded-For hop (set by the proxy in front), else unknown. */
export function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}
