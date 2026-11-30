import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import type { Request } from 'express';
import type { StaffUser } from '../auth/auth.types.js';
import type { Database } from '../db/database.js';
import { memberships, type Role, stores, type Store } from '../db/schema.js';

const RANK: Record<Role, number> = { agent: 1, admin: 2, owner: 3 };
const ROLE_KEY = 'store-role';

/**
 * Routes under `stores/:storeId/...` declare the least role they need. The guard
 * loads the store and the caller's membership; a store the caller isn't a member of
 * is a 404 (its existence isn't revealed), too low a role is a 403.
 */
export const StoreRole = (role: Role) => SetMetadata(ROLE_KEY, role);

export interface StoreAccess {
  store: Store;
  role: Role;
}

@Injectable()
export class StoreAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @InjectDrizzle() private readonly db: Database,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const needed = this.reflector.getAllAndOverride<Role | undefined>(ROLE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!needed) return true;
    const req = context.switchToHttp().getRequest<Request & { user?: StaffUser; storeAccess?: StoreAccess }>();
    const storeId = req.params.storeId;
    if (typeof storeId !== 'string' || !/^[0-9a-f-]{36}$/i.test(storeId) || !req.user) {
      throw new NotFoundException('Store not found.');
    }
    const [row] = await this.db
      .select({ store: stores, role: memberships.role })
      .from(stores)
      .innerJoin(memberships, and(eq(memberships.storeId, stores.id), eq(memberships.userId, req.user.id)))
      .where(eq(stores.id, storeId));
    if (!row && !req.user.isPlatformAdmin) throw new NotFoundException('Store not found.');
    const access: StoreAccess = row
      ? { store: row.store, role: row.role }
      : await this.asPlatformAdmin(storeId);
    if (RANK[access.role] < RANK[needed]) {
      throw new ForbiddenException(`This needs the ${needed} role in this store.`);
    }
    req.storeAccess = access;
    return true;
  }

  private async asPlatformAdmin(storeId: string): Promise<StoreAccess> {
    const [store] = await this.db.select().from(stores).where(eq(stores.id, storeId));
    if (!store) throw new NotFoundException('Store not found.');
    return { store, role: 'owner' };
  }
}

/** The store loaded by StoreAccessGuard (and the caller's role in it). */
export const CurrentStore = createParamDecorator((field: 'role' | undefined, ctx: ExecutionContext) => {
  const access = ctx.switchToHttp().getRequest<{ storeAccess: StoreAccess }>().storeAccess;
  return field === 'role' ? access.role : access.store;
});
