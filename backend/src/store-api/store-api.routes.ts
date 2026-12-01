import { type RequestHandler, Router } from 'express';
import { z } from 'zod';
import { productView, shopperOrderView } from '../catalog/views.js';
import type { AppContext } from '../context.js';
import type { Product, Store } from '../db/schema.js';
import { currentStore, currentUser } from '../http/request.js';
import { body, handle, param, parse } from '../http/route.js';

const email = z.email().max(320);
const productQuery = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(48),
});
const orderSchema = z.object({
  customer: z.object({
    email,
    name: z.string().trim().min(1).max(100),
    phone: z.string().trim().max(20).optional(),
  }),
  items: z
    .array(z.object({ sku: z.string().trim().min(1).max(64), quantity: z.number().int().min(1).max(10) }))
    .min(1)
    .max(20),
  shippingAddress: z.object({
    name: z.string().trim().max(100).optional(),
    line1: z.string().trim().min(1).max(200),
    city: z.string().trim().min(1).max(80),
    state: z.string().trim().max(80).optional(),
    pincode: z.string().trim().regex(/^[0-9A-Za-z -]{3,10}$/, 'Enter a valid postal code'),
    country: z.string().trim().max(60).optional(),
  }),
  paymentMethod: z.enum(['cod', 'prepaid']),
});

/** What a storefront sees of a product: no internal ids or timestamps. */
function publicProduct(p: Product, store: Store) {
  const { id: _id, active: _active, createdAt: _c, updatedAt: _u, ...rest } = productView(p);
  return { ...rest, currency: store.currency };
}

/** The store authenticated by the request's Store API key (set by the router's first middleware). */
function storeOf(req: Parameters<RequestHandler>[0]): Store {
  if (!req.apiStore) throw new Error('storeOf() used outside storeApiRouter');
  return req.apiStore;
}

/**
 * /v1/store-api: a custom website's server reads the catalogue and places orders
 * (docs/store-api.md). Authenticated with `Authorization: Bearer sk_...`.
 */
export function storeApiRouter(deps: Pick<AppContext, 'storeApi'>): Router {
  const { storeApi } = deps;
  const router = Router();

  router.use(async (req, _res, next) => {
    try {
      const header = req.header('authorization') ?? '';
      const store = await storeApi.authenticate(header.startsWith('Bearer ') ? header.slice(7).trim() : undefined);
      req.apiStore = store;
      next();
    } catch (error) {
      next(error);
    }
  });

  router.get(
    '/store',
    handle((req) => {
      const store = storeOf(req);
      return {
        name: store.name,
        currency: store.currency,
        supportEmail: store.supportEmail,
        returnWindowDays: store.returnWindowDays,
        widgetKey: store.widgetKey,
      };
    }),
  );

  router.get('/categories', handle(async (req) => ({ items: await storeApi.categories(storeOf(req)) })));

  router.get(
    '/products',
    handle(async (req) => {
      const store = storeOf(req);
      const rows = await storeApi.listProducts(store, parse(productQuery, req.query));
      return { items: rows.map((p) => publicProduct(p, store)) };
    }),
  );

  router.get(
    '/products/:sku',
    handle(async (req) => {
      const store = storeOf(req);
      return publicProduct(await storeApi.getProduct(store, param(req, 'sku', z.string().min(1).max(64))), store);
    }),
  );

  router.post(
    '/orders',
    handle(async (req) => {
      const order = await storeApi.placeOrder(storeOf(req), body(req, orderSchema));
      return shopperOrderView(order);
    }),
  );

  router.get(
    '/orders',
    handle(async (req) => {
      const rows = await storeApi.ordersFor(storeOf(req), parse(email, req.query.email));
      return { items: rows.map((r) => shopperOrderView(r.order, r.returns)) };
    }),
  );

  router.get(
    '/orders/:orderNumber',
    handle(async (req) => {
      const number = param(req, 'orderNumber', z.string().trim().min(1).max(40));
      const { order, returns } = await storeApi.orderFor(storeOf(req), number, parse(email, req.query.email));
      return shopperOrderView(order, returns);
    }),
  );

  router.post(
    '/orders/:orderNumber/cancel',
    handle(async (req) => {
      const number = param(req, 'orderNumber', z.string().trim().min(1).max(40));
      const input = body(req, z.object({ email, reason: z.string().trim().min(1).max(500) }));
      return shopperOrderView(await storeApi.cancelOrder(storeOf(req), number, input.email, input.reason));
    }, 200),
  );

  router.post(
    '/orders/:orderNumber/returns',
    handle(async (req) => {
      const number = param(req, 'orderNumber', z.string().trim().min(1).max(40));
      const input = body(
        req,
        z.object({
          email,
          reason: z.string().trim().min(1).max(500),
          itemSkus: z.array(z.string().max(64)).max(50).nullable().default(null),
        }),
      );
      const created = await storeApi.requestReturn(storeOf(req), number, input.email, input);
      return { returnNumber: created.returnNumber, status: created.status };
    }),
  );

  return router;
}

/** /stores/:storeId/integrations/store-api: create, see and revoke the store's API key (dashboard). */
export function storeApiKeyRouter(deps: Pick<AppContext, 'storeApi' | 'storeRole'>): Router {
  const { storeApi, storeRole } = deps;
  const router = Router({ mergeParams: true });

  router.get('/', storeRole('admin'), handle((req) => storeApi.keyStatus(currentStore(req))));

  router.post('/', storeRole('owner'), handle((req) => storeApi.createKey(currentStore(req), currentUser(req))));

  router.delete('/', storeRole('owner'), handle((req) => storeApi.revokeKey(currentStore(req), currentUser(req)), 204));

  return router;
}
