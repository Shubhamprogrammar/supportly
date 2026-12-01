import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { currentStore, currentUser } from '../http/request.js';
import { body, handle } from '../http/route.js';

const saveSchema = z.object({ baseUrl: z.string().trim().min(1).max(500), enabled: z.boolean() });

/** /stores/:storeId/integrations/live-lookup: the store's own orders API, asked when a shopper asks (docs/live-lookup.md). */
export function liveLookupRouter(deps: Pick<AppContext, 'liveLookup' | 'storeRole'>): Router {
  const { liveLookup, storeRole } = deps;
  const router = Router({ mergeParams: true });

  router.get('/', storeRole('admin'), handle((req) => liveLookup.settings(currentStore(req))));

  router.put('/', storeRole('owner'), handle((req) => liveLookup.save(currentStore(req), currentUser(req), body(req, saveSchema))));

  router.post('/secret', storeRole('owner'), handle((req) => liveLookup.rotateSecret(currentStore(req), currentUser(req)), 200));

  router.post('/test', storeRole('admin'), handle((req) => liveLookup.test(currentStore(req)), 200));

  router.delete('/', storeRole('owner'), handle((req) => liveLookup.remove(currentStore(req), currentUser(req)), 204));

  return router;
}
