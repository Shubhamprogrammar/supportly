import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { currentRole, currentStore, currentUser } from '../http/request.js';
import { body, handle, param } from '../http/route.js';
import type { StoreRoleMiddleware } from './store-access.js';
import {
  aiSettingsSchema,
  createStoreSchema,
  inviteSchema,
  roleSchema,
  updateStoreSchema,
  widgetSettingsSchema,
} from './stores.schemas.js';
import { type StoresService, storeView } from './stores.service.js';

const uuid = z.uuid();

/** /stores (the caller's stores) and /invites. Needs a signed-in user. */
export function storesRouter(deps: { stores: StoresService }): Router {
  const { stores } = deps;
  const router = Router();

  router.get('/stores', handle((req) => stores.listMine(currentUser(req))));

  router.post('/stores', handle((req) => stores.create(currentUser(req), body(req, createStoreSchema))));

  router.post(
    '/invites/:token/accept',
    handle((req) => stores.acceptInvite(currentUser(req), param(req, 'token', z.string().min(10).max(100))), 200),
  );

  return router;
}

/** /stores/:storeId: one store's settings and team. */
export function storeRouter(deps: { stores: StoresService; storeRole: StoreRoleMiddleware }): Router {
  const { stores, storeRole } = deps;
  const router = Router({ mergeParams: true });

  router.get('/', storeRole('agent'), handle((req) => storeView(currentStore(req), currentRole(req))));

  router.patch(
    '/',
    storeRole('admin'),
    handle(async (req) =>
      storeView(await stores.update(currentStore(req), currentUser(req), body(req, updateStoreSchema)), currentRole(req)),
    ),
  );

  router.patch(
    '/ai-settings',
    storeRole('admin'),
    handle(async (req) =>
      storeView(await stores.updateAiSettings(currentStore(req), currentUser(req), body(req, aiSettingsSchema)), currentRole(req)),
    ),
  );

  router.patch(
    '/widget-settings',
    storeRole('admin'),
    handle(async (req) =>
      storeView(await stores.updateWidgetSettings(currentStore(req), body(req, widgetSettingsSchema)), currentRole(req)),
    ),
  );

  /** The snippet to paste into the store's website. */
  router.get(
    '/install',
    storeRole('agent'),
    handle((req) => {
      const store = currentStore(req);
      const origin = config().WEB_ORIGIN;
      return {
        widgetKey: store.widgetKey,
        snippet: `<script src="${origin}/widget/loader.js" data-key="${store.widgetKey}" async></script>`,
        identityExample:
          'window.SupportWidget = { identity: { email, name, hash } } // hash = HMAC-SHA256(identitySecret, email), computed on your server',
      };
    }),
  );

  router.post(
    '/rotate/:what',
    storeRole('owner'),
    handle(async (req) => {
      const what = param(req, 'what', z.enum(['widgetKey', 'identitySecret']));
      return storeView(await stores.rotate(currentStore(req), currentUser(req), what), 'owner');
    }, 200),
  );

  router.delete('/', storeRole('owner'), handle((req) => stores.remove(currentStore(req), currentUser(req)), 204));

  // --- team ---

  router.get('/members', storeRole('agent'), handle((req) => stores.members(currentStore(req))));

  router.post(
    '/members',
    storeRole('admin'),
    handle((req) => {
      const input = body(req, inviteSchema);
      return stores.invite(currentStore(req), currentUser(req), input.email, input.role);
    }),
  );

  router.delete(
    '/invites/:inviteId',
    storeRole('admin'),
    handle((req) => stores.revokeInvite(currentStore(req), param(req, 'inviteId', uuid)), 204),
  );

  router.patch(
    '/members/:userId',
    storeRole('owner'),
    handle(
      (req) => stores.changeRole(currentStore(req), currentUser(req), param(req, 'userId', uuid), body(req, roleSchema).role),
      204,
    ),
  );

  router.delete(
    '/members/:userId',
    storeRole('admin'),
    handle((req) => stores.removeMember(currentStore(req), currentUser(req), param(req, 'userId', uuid)), 204),
  );

  return router;
}
