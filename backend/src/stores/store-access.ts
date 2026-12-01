import { and, eq } from 'drizzle-orm';
import type { RequestHandler } from 'express';
import type { Database } from '../db/database.js';
import { memberships, type Role, stores } from '../db/schema.js';
import { ForbiddenError, NotFoundError } from '../http/errors.js';
import type { StoreAccess } from '../http/request.js';

const RANK: Record<Role, number> = { agent: 1, admin: 2, owner: 3 };

/**
 * Routes under `/stores/:storeId/...` declare the least role they need:
 * `router.get('/x', storeRole('agent'), handle(...))`. It loads the store and the caller's
 * membership into `req.storeAccess`. A store the caller isn't a member of is a 404 (its
 * existence isn't revealed); too low a role is a 403. Platform admins act as owners.
 *
 * The router must be created with `Router({ mergeParams: true })` so `:storeId` is visible.
 */
export function createStoreRole(db: Database) {
  return (needed: Role): RequestHandler =>
    async (req, _res, next) => {
      try {
        const storeId = req.params.storeId;
        if (typeof storeId !== 'string' || !/^[0-9a-f-]{36}$/i.test(storeId) || !req.user) {
          throw new NotFoundError('Store not found.');
        }
        // Several middlewares on one route reuse the first lookup.
        let access: StoreAccess | undefined = req.storeAccess?.store.id === storeId ? req.storeAccess : undefined;
        if (!access) {
          const [row] = await db
            .select({ store: stores, role: memberships.role })
            .from(stores)
            .innerJoin(memberships, and(eq(memberships.storeId, stores.id), eq(memberships.userId, req.user.id)))
            .where(eq(stores.id, storeId));
          if (row) access = { store: row.store, role: row.role };
          else if (req.user.isPlatformAdmin) {
            const [store] = await db.select().from(stores).where(eq(stores.id, storeId));
            if (store) access = { store, role: 'owner' };
          }
        }
        if (!access) throw new NotFoundError('Store not found.');
        if (RANK[access.role] < RANK[needed]) throw new ForbiddenError(`This needs the ${needed} role in this store.`);
        req.storeAccess = access;
        next();
      } catch (error) {
        next(error);
      }
    };
}

export type StoreRoleMiddleware = ReturnType<typeof createStoreRole>;
