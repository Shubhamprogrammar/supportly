import { rateLimit } from 'express-rate-limit';

/**
 * Per-IP request limits (in memory, per instance), answering with the usual error body.
 * The whole API allows 300 requests a minute; sign-in and sign-up 10.
 * RATE_LIMITS=off turns them off (the test suite, which signs up many users from one address).
 */
export function limit(requestsPerMinute: number) {
  return rateLimit({
    windowMs: 60_000,
    limit: requestsPerMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => process.env.RATE_LIMITS === 'off',
    handler: (_req, res) => {
      res.status(429).json({ error: { code: 'rate_limited', message: 'Too many requests. Please wait a moment.' } });
    },
  });
}
