import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { currentStore, currentUser } from '../http/request.js';
import { body, handle } from '../http/route.js';

/** /stores/:storeId/billing: the plan, usage and upgrades. */
export function billingRouter(deps: Pick<AppContext, 'billing' | 'storeRole'>): Router {
  const { billing, storeRole } = deps;
  const router = Router({ mergeParams: true });

  router.get('/', storeRole('agent'), handle((req) => billing.overview(currentStore(req))));

  router.post(
    '/checkout',
    storeRole('owner'),
    handle((req) => {
      const { plan } = body(req, z.object({ plan: z.enum(['free', 'starter', 'growth']) }));
      return billing.checkout(currentStore(req), currentUser(req), plan);
    }, 200),
  );

  return router;
}

/** /billing/webhook: Stripe events (public; checked by signature over the raw body). */
export function billingWebhookRouter(deps: Pick<AppContext, 'billing'>): Router {
  const router = Router();

  router.post(
    '/webhook',
    handle(async (req) => {
      await deps.billing.handleWebhook(req.rawBody, req.header('stripe-signature'));
      return { received: true };
    }, 200),
  );

  return router;
}
