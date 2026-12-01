import { and, count, eq, gt, isNull } from 'drizzle-orm';
import type { AiClient } from '../ai/ai-client.service.js';
import type { StaffUser } from '../auth/auth.types.js';
import type { UsersRepository } from '../auth/users.repository.js';
import type { AuditService } from '../common/audit.service.js';
import { randomToken, sha256 } from '../common/crypto.js';
import type { MailService } from '../common/mail.service.js';
import { config } from '../config.js';
import { type Database, isUniqueViolation } from '../db/database.js';
import { invites, memberships, type Role, type Store, stores, users } from '../db/schema.js';
import type { DemoDataService } from '../catalog/demo-data.service.js';
import { DEFAULT_AI_SETTINGS, DEFAULT_WIDGET_SETTINGS, PLAN_LIMITS } from './defaults.js';
import type { z } from 'zod';
import type {
  aiSettingsSchema,
  createStoreSchema,
  updateStoreSchema,
  widgetSettingsSchema,
} from './stores.schemas.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../http/errors.js';
import { createLogger } from '../http/logger.js';

const INVITE_DAYS = 7;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the dashboard sees of a store (secrets only for admins, see `view`). */
export function storeView(store: Store, role: Role) {
  const admin = role !== 'agent';
  return {
    id: store.id,
    name: store.name,
    websiteUrl: store.websiteUrl,
    supportEmail: store.supportEmail,
    currency: store.currency,
    timezone: store.timezone,
    returnWindowDays: store.returnWindowDays,
    plan: store.plan,
    isDemo: store.isDemo,
    role,
    aiSettings: store.aiSettings,
    widgetSettings: store.widgetSettings,
    widgetKey: store.widgetKey,
    allowedDomains: store.allowedDomains,
    identitySecret: admin ? store.identitySecret : undefined,
    createdAt: store.createdAt,
  };
}

export function createStoresService(db: Database, ai: AiClient, audit: AuditService, mail: MailService, usersRepo: UsersRepository, demo: DemoDataService) {
  const logger = createLogger('Stores');


  /** A store by id (for the AI service and webhooks, which aren't members). Malformed ids are simply not found. */
  async function findById(id: string): Promise<Store> {
    if (!UUID.test(id)) throw new NotFoundError('Store not found.');
    const [store] = await db.select().from(stores).where(eq(stores.id, id));
    if (!store) throw new NotFoundError('Store not found.');
    return store;
  }

  async function listMine(user: StaffUser) {
    const rows = await db
      .select({ store: stores, role: memberships.role })
      .from(memberships)
      .innerJoin(stores, eq(stores.id, memberships.storeId))
      .where(eq(memberships.userId, user.id))
      .orderBy(stores.createdAt);
    return rows.map((r) => storeView(r.store, r.role));
  }

  async function create(user: StaffUser, input: z.infer<typeof createStoreSchema>) {
    const store = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(stores)
        .values({
          name: input.name,
          websiteUrl: input.websiteUrl ?? null,
          supportEmail: input.supportEmail ?? null,
          currency: input.currency,
          timezone: input.timezone,
          widgetKey: `pk_${randomToken(18)}`,
          identitySecret: randomToken(32),
          aiSettings: { ...DEFAULT_AI_SETTINGS, assistantName: `${input.name.split(' ')[0]} Assistant`.slice(0, 40) },
          widgetSettings: DEFAULT_WIDGET_SETTINGS,
          isDemo: input.withDemoData,
        })
        .returning();
      await tx.insert(memberships).values({ storeId: created.id, userId: user.id, role: 'owner' });
      return created;
    });
    await audit.record({ storeId: store.id, actorType: 'user', actorId: user.id, action: 'store.created' });
    if (input.withDemoData) await demo.seed(store);
    return storeView(store, 'owner');
  }

  async function update(store: Store, user: StaffUser, input: z.infer<typeof updateStoreSchema>) {
    const [updated] = await db.update(stores).set(input).where(eq(stores.id, store.id)).returning();
    await audit.record({
      storeId: store.id,
      actorType: 'user',
      actorId: user.id,
      action: 'store.updated',
      details: { fields: Object.keys(input) },
    });
    return updated;
  }

  async function updateAiSettings(store: Store, user: StaffUser, input: z.infer<typeof aiSettingsSchema>) {
    const aiSettings = { ...store.aiSettings, ...input };
    const [updated] = await db.update(stores).set({ aiSettings }).where(eq(stores.id, store.id)).returning();
    await audit.record({
      storeId: store.id,
      actorType: 'user',
      actorId: user.id,
      action: 'store.ai_settings_updated',
      details: { fields: Object.keys(input) },
    });
    return updated;
  }

  async function updateWidgetSettings(store: Store, input: z.infer<typeof widgetSettingsSchema>) {
    const widgetSettings = { ...store.widgetSettings, ...input };
    const [updated] = await db.update(stores).set({ widgetSettings }).where(eq(stores.id, store.id)).returning();
    return updated;
  }

  /** New widget key (the old snippet stops working) or identity secret. */
  async function rotate(store: Store, user: StaffUser, what: 'widgetKey' | 'identitySecret') {
    const value = what === 'widgetKey' ? `pk_${randomToken(18)}` : randomToken(32);
    const [updated] = await db.update(stores).set({ [what]: value }).where(eq(stores.id, store.id)).returning();
    await audit.record({ storeId: store.id, actorType: 'user', actorId: user.id, action: `store.${what}_rotated` });
    return updated;
  }

  async function remove(store: Store, user: StaffUser) {
    await db.delete(stores).where(eq(stores.id, store.id));
    await ai.deleteStoreKnowledge(store.id);
    logger.log(`store ${store.id} deleted by ${user.id}`);
  }

  // --- team ---------------------------------------------------------------------------

  async function members(store: Store) {
    const rows = await db
      .select({ id: users.id, email: users.email, name: users.name, role: memberships.role, joinedAt: memberships.createdAt })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.storeId, store.id))
      .orderBy(memberships.createdAt);
    const pending = await db
      .select({ id: invites.id, email: invites.email, role: invites.role, expiresAt: invites.expiresAt })
      .from(invites)
      .where(and(eq(invites.storeId, store.id), isNull(invites.acceptedAt), gt(invites.expiresAt, new Date())));
    return { members: rows, invites: pending };
  }

  async function seatsUsed(storeId: string) {
    const [{ n }] = await db.select({ n: count() }).from(memberships).where(eq(memberships.storeId, storeId));
    return n;
  }

  async function invite(store: Store, by: StaffUser, email: string, role: Role) {
    if ((await seatsUsed(store.id)) >= PLAN_LIMITS[store.plan].seats) {
      throw new ForbiddenError(`Your ${PLAN_LIMITS[store.plan].label} plan includes ${PLAN_LIMITS[store.plan].seats} seats. Upgrade to add more.`);
    }
    const existing = await usersRepo.findByEmail(email);
    if (existing) {
      // Already has an account: add them straight away.
      try {
        await db.insert(memberships).values({ storeId: store.id, userId: existing.id, role });
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictError('They are already a member of this store.');
        throw error;
      }
      await mail.send(email, `You've been added to ${store.name}`, `${by.name} added you to ${store.name} as ${role}.\n\nSign in: ${config().WEB_ORIGIN}/login`);
      return { added: true as const };
    }
    const token = randomToken(24);
    await db.insert(invites).values({
      storeId: store.id,
      email,
      role,
      tokenHash: sha256(token),
      invitedBy: by.id,
      expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
    });
    const link = `${config().WEB_ORIGIN}/invite/${token}`;
    await mail.send(email, `Join ${store.name} on the support dashboard`, `${by.name} invited you to help with support at ${store.name}.\n\nAccept the invite (valid ${INVITE_DAYS} days): ${link}`);
    await audit.record({ storeId: store.id, actorType: 'user', actorId: by.id, action: 'team.invited', details: { email, role } });
    // The link is returned too, so it can be shared directly when email isn't set up.
    return { added: false as const, inviteLink: mail.configured ? undefined : link };
  }

  async function acceptInvite(user: StaffUser, token: string) {
    const [pending] = await db
      .select()
      .from(invites)
      .where(and(eq(invites.tokenHash, sha256(token)), isNull(invites.acceptedAt), gt(invites.expiresAt, new Date())));
    if (!pending) throw new NotFoundError('This invite is invalid or has expired.');
    if (pending.email !== user.email) {
      throw new ForbiddenError(`This invite is for ${pending.email}. Sign in with that email to accept it.`);
    }
    await db.transaction(async (tx) => {
      await tx.update(invites).set({ acceptedAt: new Date() }).where(eq(invites.id, pending.id));
      await tx.insert(memberships).values({ storeId: pending.storeId, userId: user.id, role: pending.role }).onConflictDoNothing();
    });
    return { storeId: pending.storeId };
  }

  async function revokeInvite(store: Store, inviteId: string) {
    const deleted = await db.delete(invites).where(and(eq(invites.id, inviteId), eq(invites.storeId, store.id))).returning();
    if (!deleted.length) throw new NotFoundError('Invite not found.');
  }

  async function changeRole(store: Store, by: StaffUser, userId: string, role: Role) {
    await ensureNotLastOwner(store.id, userId, role);
    const updated = await db
      .update(memberships)
      .set({ role })
      .where(and(eq(memberships.storeId, store.id), eq(memberships.userId, userId)))
      .returning();
    if (!updated.length) throw new NotFoundError('Member not found.');
    await audit.record({ storeId: store.id, actorType: 'user', actorId: by.id, action: 'team.role_changed', targetId: userId, details: { role } });
  }

  async function removeMember(store: Store, by: StaffUser, userId: string) {
    await ensureNotLastOwner(store.id, userId, null);
    const deleted = await db
      .delete(memberships)
      .where(and(eq(memberships.storeId, store.id), eq(memberships.userId, userId)))
      .returning();
    if (!deleted.length) throw new NotFoundError('Member not found.');
    await audit.record({ storeId: store.id, actorType: 'user', actorId: by.id, action: 'team.removed', targetId: userId });
  }

  /** A store must always keep at least one owner. */
  async function ensureNotLastOwner(storeId: string, userId: string, newRole: Role | null) {
    if (newRole === 'owner') return;
    const owners = await db
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(and(eq(memberships.storeId, storeId), eq(memberships.role, 'owner')));
    if (owners.length === 1 && owners[0].userId === userId) {
      throw new ConflictError('A store needs at least one owner. Make someone else owner first.');
    }
  }
  return { findById, listMine, create, update, updateAiSettings, updateWidgetSettings, rotate, remove, members, invite, acceptInvite, revokeInvite, changeRole, removeMember };
}

export type StoresService = ReturnType<typeof createStoresService>;
