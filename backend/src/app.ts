import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type Express } from 'express';
import { analyticsRouter } from './analytics/analytics.routes.js';
import { authenticate, requireUser } from './auth/auth.middleware.js';
import { authRouter } from './auth/auth.routes.js';
import { billingRouter, billingWebhookRouter } from './billing/billing.routes.js';
import { catalogRouter } from './catalog/catalog.routes.js';
import { config } from './config.js';
import type { AppContext } from './context.js';
import { inboxRouter } from './conversations/inbox.routes.js';
import { healthRouter } from './health.routes.js';
import { errorHandler, notFoundHandler } from './http/errors.js';
import { limit } from './http/rate-limit.js';
import { shopifyRouter, shopifyWebhookRouter } from './integrations/shopify.routes.js';
import { internalRouter } from './internal/internal.routes.js';
import { knowledgeRouter } from './knowledge/knowledge.routes.js';
import { liveLookupRouter } from './live-lookup/live-lookup.routes.js';
import { storeApiKeyRouter, storeApiRouter } from './store-api/store-api.routes.js';
import { storeRouter, storesRouter } from './stores/stores.routes.js';
import { widgetRouter } from './widget/widget.routes.js';

/**
 * The HTTP API. Order matters:
 * 1. request id, CORS (development), JSON bodies (keeping the raw bytes for webhook signatures)
 * 2. machine-to-machine routes without the per-IP limit: health, the AI service's internal API, webhooks,
 *    the Store API
 * 3. the per-IP limit, the session cookie, public routes (sign-in, the shopper widget)
 * 4. everything else needs a signed-in dashboard user
 */
export function createApp(ctx: AppContext): Express {
  const settings = config();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind the Next.js proxy or a load balancer: real client IPs

  app.use((req, res, next) => {
    const incoming = req.header('x-request-id');
    res.setHeader('X-Request-Id', incoming && /^[\w.-]{1,128}$/.test(incoming) ? incoming : randomUUID());
    next();
  });
  // The widget loader runs on each store's own website and reads the widget's public settings
  // from there, so that one route may be read from any origin (no cookies; nothing private).
  const PUBLIC_CROSS_ORIGIN = '/v1/widget/config';
  app.use(PUBLIC_CROSS_ORIGIN, cors({ origin: '*', methods: ['GET'] }));
  if (settings.NODE_ENV !== 'production') {
    // The dashboard goes through the Next.js proxy (same origin); this is for direct calls in development.
    const dashboardOnly = cors({ origin: settings.WEB_ORIGIN, credentials: true });
    app.use((req, res, next) => (req.path === PUBLIC_CROSS_ORIGIN ? next() : dashboardOnly(req, res, next)));
  }
  // CSV imports and knowledge text can be large; most bodies are tiny.
  app.use(
    express.json({
      limit: '6mb',
      verify: (req, _res, buf) => {
        (req as express.Request).rawBody = buf;
      },
    }),
  );

  app.use('/health', healthRouter(ctx));
  app.use('/internal/stores/:storeId', internalRouter(ctx));
  app.use('/billing', billingWebhookRouter(ctx));
  app.use('/webhooks/shopify', shopifyWebhookRouter(ctx));
  // Store websites' servers (one IP for all their shoppers), authenticated by a per-store key.
  app.use('/v1/store-api', storeApiRouter(ctx));

  app.use(limit(300));
  app.use(authenticate(ctx.sessions, ctx.users));
  app.use('/auth', authRouter(ctx));
  app.use('/v1/widget', widgetRouter(ctx));

  app.use(['/stores', '/invites'], requireUser);
  app.use(storesRouter(ctx));
  app.use('/stores/:storeId/analytics', analyticsRouter(ctx));
  app.use('/stores/:storeId/billing', billingRouter(ctx));
  app.use('/stores/:storeId/integrations/shopify', shopifyRouter(ctx));
  app.use('/stores/:storeId/integrations/store-api', storeApiKeyRouter(ctx));
  app.use('/stores/:storeId/integrations/live-lookup', liveLookupRouter(ctx));
  app.use('/stores/:storeId/knowledge', knowledgeRouter(ctx));
  app.use('/stores/:storeId', storeRouter(ctx), catalogRouter(ctx), inboxRouter(ctx));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
