import type { Request } from 'express';
import type { StaffUser } from '../auth/auth.types.js';
import type { SessionRecord } from '../auth/sessions.js';
import type { Role, Store } from '../db/schema.js';
import { UnauthorizedError } from './errors.js';

export interface StoreAccess {
  store: Store;
  role: Role;
}

declare module 'express-serve-static-core' {
  interface Request {
    /** The signed-in dashboard user (set by `authenticate`). */
    user?: StaffUser;
    session?: SessionRecord;
    /** Set by `storeRole()` on `/stores/:storeId/...` routes. */
    storeAccess?: StoreAccess;
    /** The store authenticated by a Store API key (`/v1/store-api`): a website, not a staff member. */
    apiStore?: Store;
    /** The exact bytes of a JSON body, for webhook signatures. */
    rawBody?: Buffer;
  }
}

/** The signed-in user; routes behind `requireUser` always have one. */
export function currentUser(req: Request): StaffUser {
  if (!req.user) throw new UnauthorizedError();
  return req.user;
}

/** The store loaded by `storeRole()`. */
export function currentStore(req: Request): Store {
  if (!req.storeAccess) throw new Error('currentStore() used on a route without storeRole()');
  return req.storeAccess.store;
}

/** The caller's role in the store loaded by `storeRole()`. */
export function currentRole(req: Request): Role {
  if (!req.storeAccess) throw new Error('currentRole() used on a route without storeRole()');
  return req.storeAccess.role;
}
