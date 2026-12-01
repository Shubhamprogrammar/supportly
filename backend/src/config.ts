import { z } from 'zod';

/**
 * Every setting the backend reads, validated once at startup. A missing or bad
 * value stops the app with a message naming it, instead of failing later.
 */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  // The dashboard's origin (Next.js). Used for CORS-free cookie sign-in and links in emails.
  WEB_ORIGIN: z.url().default('http://localhost:3000'),
  // Where the widget and dashboard reach this API from the browser (links in snippets).
  PUBLIC_API_URL: z.url().default('http://localhost:3000/api'),

  DATABASE_URL: z.string().min(1).default('postgresql://postgres:postgres@localhost:5433/support'),
  REDIS_URL: z.string().min(1).default('redis://localhost:6380/1'),

  // Signs widget session tokens (shoppers). 32+ bytes.
  WIDGET_JWT_SECRET: z.string().min(32),

  // The Python AI service, and the shared keys in both directions.
  AI_SERVICE_URL: z.url().default('http://localhost:8000/api/v1'),
  AI_SERVICE_KEY: z.string().min(32), // sent to Python (its INTERNAL_SERVICE_KEY)
  INTERNAL_API_KEY: z.string().min(32), // Python sends it to us (its COMMERCE_API_KEY)
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),

  // Email (OTP codes, invites, transcripts). Without SMTP, emails are logged in development.
  SMTP_URL: z.string().optional(),
  EMAIL_FROM: z.string().default('Support <no-reply@localhost>'),

  // Billing. Without a Stripe key, plans can be switched freely (development only).
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_PRICE_STARTER: z.string().optional(),
  STRIPE_PRICE_GROWTH: z.string().optional(),

  // Encrypts integration credentials (Shopify access tokens) at rest. 32+ bytes.
  ENCRYPTION_KEY: z.string().min(32),

  // Live order lookup calls each store's own API. Private, loopback and link-local addresses are
  // refused in production unless this is true (e.g. a store's API on your private network).
  LIVE_LOOKUP_ALLOW_PRIVATE: z.stringbool().default(false),
});

export type Config = z.infer<typeof schema>;

let cached: Config | undefined;

export function config(): Config {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
      throw new Error(`Invalid backend configuration:\n  ${problems.join('\n  ')}`);
    }
    cached = parsed.data;
  }
  return cached;
}

/** For tests: forget the cached configuration so new env values are read. */
export function resetConfig(): void {
  cached = undefined;
}
