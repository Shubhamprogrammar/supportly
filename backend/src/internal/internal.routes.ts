import { type Request, type RequestHandler, Router } from 'express';
import { z } from 'zod';
import { normalise } from '../catalog/orders.service.js';
import { productView } from '../catalog/views.js';
import { safeEqual } from '../common/crypto.js';
import { config } from '../config.js';
import type { AppContext } from '../context.js';
import type { ConversationsService } from '../conversations/conversations.service.js';
import type { Store } from '../db/schema.js';
import { UnauthorizedError } from '../http/errors.js';
import { body, handle, param, parse, query } from '../http/route.js';

const uuid = z.uuid();
const orderNumber = z.string().trim().min(1).max(40).transform(normalise);
const summarySchema = z
  .object({
    issue: z.string().max(1000),
    attempted: z.string().max(1000),
    order_numbers: z.array(z.string().max(40)).max(10),
    sentiment: z.string().max(40),
    next_step: z.string().max(1000),
    language: z.string().max(40),
  })
  .nullable()
  .default(null);

const searchQuery = z.object({
  q: z.string().trim().min(1).max(200),
  limit: z.coerce.number().int().min(1).max(10).default(5),
  maxPrice: z.coerce.number().min(0).optional(),
});
const returnSchema = z.object({
  reason: z.string().trim().min(1).max(500),
  itemSkus: z.array(z.string().max(64)).max(50).nullable().default(null),
  conversationId: uuid.nullable().default(null),
});
const cancelSchema = z.object({ reason: z.string().trim().min(1).max(500), conversationId: uuid.nullable().default(null) });
const handoffSchema = z.object({
  conversationId: uuid,
  customerId: uuid,
  reason: z.string().trim().min(1).max(500),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  requestedBy: z.enum(['assistant', 'customer', 'rule']).default('assistant'),
  summary: summarySchema,
});

/** Only the Python AI service may call /internal routes (X-Internal-Key = INTERNAL_API_KEY). */
const requireInternalKey: RequestHandler = (req, _res, next) => {
  const key = req.header('x-internal-key') ?? '';
  next(key && safeEqual(key, config().INTERNAL_API_KEY) ? undefined : new UnauthorizedError('Invalid internal key.'));
};

/**
 * /internal/stores/:storeId: the API the Python AI service calls while answering a shopper (its tools).
 * Answers are what the shopper may see: order details only for a verified shopper,
 * and only orders placed with their verified email.
 */
export function internalRouter(deps: Pick<AppContext, 'stores' | 'catalog' | 'orderLookup' | 'conversations'>): Router {
  const { stores, catalog, orderLookup, conversations } = deps;
  const router = Router({ mergeParams: true });
  router.use(requireInternalKey);

  const loadStore = (req: Request) => stores.findById(String(req.params.storeId));
  const loadCustomer = (store: Store, req: Request) => catalog.getCustomer(store, String(req.params.customerId));

  router.get(
    '/ai-config',
    handle(async (req) => {
      const store = await loadStore(req);
      const ai = store.aiSettings;
      return {
        storeId: store.id,
        storeName: store.name,
        assistantName: ai.assistantName,
        tone: ai.tone,
        websiteUrl: store.websiteUrl,
        supportEmail: store.supportEmail,
        currency: store.currency,
        timezone: store.timezone,
        customInstructions: ai.customInstructions,
        bannedTopics: ai.bannedTopics,
        allowedActions: ai.allowedActions,
        handoffEnabled: ai.handoffEnabled,
        memoryEnabled: ai.memoryEnabled,
        businessHours: ai.businessHours,
      };
    }),
  );

  router.get(
    '/products/search',
    handle(async (req) => {
      const input = parse(searchQuery, req.query);
      const store = await loadStore(req);
      const rows = await catalog.searchProducts(store, input.q, input.limit, input.maxPrice);
      return { items: rows.map((p) => ({ ...productView(p), currency: store.currency })) };
    }),
  );

  router.get(
    '/customers/:customerId/orders',
    handle(async (req) => {
      const limit = query(req, 'limit', z.coerce.number().int().min(1).max(10).default(5));
      const store = await loadStore(req);
      return { items: await orderLookup.listForCustomer(store, await loadCustomer(store, req), limit) };
    }),
  );

  router.get(
    '/customers/:customerId/orders/:orderNumber',
    handle(async (req) => {
      const number = param(req, 'orderNumber', orderNumber);
      const store = await loadStore(req);
      return orderLookup.getForCustomer(store, await loadCustomer(store, req), number);
    }),
  );

  router.get(
    '/customers/:customerId/orders/:orderNumber/return-eligibility',
    handle(async (req) => {
      const number = param(req, 'orderNumber', orderNumber);
      const store = await loadStore(req);
      return orderLookup.returnEligibility(store, await loadCustomer(store, req), number);
    }),
  );

  router.post(
    '/customers/:customerId/orders/:orderNumber/returns',
    handle(async (req) => {
      const number = param(req, 'orderNumber', orderNumber);
      const input = body(req, returnSchema);
      const store = await loadStore(req);
      return orderLookup.startReturn(store, await loadCustomer(store, req), number, input);
    }),
  );

  router.post(
    '/customers/:customerId/orders/:orderNumber/cancel',
    handle(async (req) => {
      const number = param(req, 'orderNumber', orderNumber);
      const input = body(req, cancelSchema);
      const store = await loadStore(req);
      return orderLookup.cancel(store, await loadCustomer(store, req), number, input);
    }, 200),
  );

  router.post(
    '/handoffs',
    handle(async (req) => {
      const input: Parameters<ConversationsService['receiveHandoff']>[1] = body(req, handoffSchema);
      return conversations.receiveHandoff(await loadStore(req), input);
    }, 200),
  );

  return router;
}
