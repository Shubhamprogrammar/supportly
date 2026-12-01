import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { currentStore } from '../http/request.js';
import { body, handle, param } from '../http/route.js';

const connectSchema = z.object({
  shopDomain: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/, 'Use your-shop.myshopify.com'),
  accessToken: z.string().trim().min(10).max(200),
  webhookSecret: z.string().trim().min(10).max(200).optional(),
});

/** /stores/:storeId/integrations/shopify: connect, sync and disconnect a Shopify shop. */
export function shopifyRouter(deps: Pick<AppContext, 'shopify' | 'storeRole'>): Router {
  const { shopify, storeRole } = deps;
  const router = Router({ mergeParams: true });

  router.get(
    '/',
    storeRole('admin'),
    handle(async (req) => {
      const store = currentStore(req);
      const row = await shopify.get(store);
      return row
        ? { connected: true, shopDomain: row.config.shopDomain, status: row.status, lastSyncAt: row.lastSyncAt, lastError: row.lastError, webhookUrl: `/api/webhooks/shopify/${store.id}` }
        : { connected: false };
    }),
  );

  router.post('/', storeRole('owner'), handle((req) => shopify.connect(currentStore(req), body(req, connectSchema)), 200));

  router.post('/sync', storeRole('admin'), handle((req) => shopify.sync(currentStore(req)), 200));

  router.delete('/', storeRole('owner'), handle((req) => shopify.disconnect(currentStore(req)), 204));

  return router;
}

/** /webhooks/shopify/:storeId: order and product updates (public; checked by HMAC over the raw body). */
export function shopifyWebhookRouter(deps: Pick<AppContext, 'shopify'>): Router {
  const router = Router();

  router.post(
    '/:storeId',
    handle(async (req) => {
      const storeId = param(req, 'storeId', z.uuid());
      await deps.shopify.handleWebhook(storeId, req.rawBody, req.header('x-shopify-hmac-sha256'), req.header('x-shopify-topic'));
      return { ok: true };
    }, 200),
  );

  return router;
}
