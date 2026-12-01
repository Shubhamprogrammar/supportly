import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { currentStore } from '../http/request.js';
import { handle, parse } from '../http/route.js';

const rangeSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

/** /stores/:storeId/analytics: support metrics over a date range (test chats excluded). */
export function analyticsRouter(deps: Pick<AppContext, 'analytics' | 'storeRole'>): Router {
  const { analytics, storeRole } = deps;
  const router = Router({ mergeParams: true });

  router.get(
    '/',
    storeRole('agent'),
    handle((req) => analytics.report(currentStore(req), parse(rangeSchema, req.query))),
  );

  return router;
}
