import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { StaffUser } from '../auth/auth.types.js';
import { CANCELLABLE } from '../catalog/views.js';
import type { AuditService } from '../common/audit.service.js';
import { decrypt, encrypt, randomToken } from '../common/crypto.js';
import { config } from '../config.js';
import type { Database } from '../db/database.js';
import { integrations, type LiveLookupConfig, type Store } from '../db/schema.js';
import { AppException, BadRequestError, NotFoundError } from '../http/errors.js';
import { createLogger } from '../http/logger.js';
import { OutboundError, signedRequest } from './signed-http.js';

/** An order as the AI and the widget see it: the same shape as `shopperOrderView`. */
export type LiveOrder = z.infer<typeof orderSchema>['view'];

const date = z.coerce.date();
const text = (max: number) => z.string().max(10_000).transform((s) => s.slice(0, max));
const nullableDate = z.union([date, z.null()]).optional().transform((v) => v ?? null);
const nullableText = (max: number) => z.union([text(max), z.null()]).optional().transform((v) => v ?? null);

/** What a store's system may answer for one order (docs/live-lookup.md); extra fields are ignored. */
const orderSchema = z
  .object({
    orderNumber: z.union([z.string(), z.number()]).transform((v) => String(v).replace(/^#/, '').slice(0, 40)),
    status: z.enum(['pending', 'confirmed', 'shipped', 'delivered', 'cancelled', 'returned']),
    placedAt: date,
    total: z.coerce.number(),
    currency: text(10),
    paymentStatus: nullableText(40),
    items: z
      .array(z.object({ sku: text(64), title: text(300), quantity: z.coerce.number().int().min(0), price: z.coerce.number() }))
      .max(200),
    fulfillment: z
      .object({
        carrier: nullableText(80),
        trackingNumber: nullableText(120),
        trackingUrl: nullableText(500),
        shippedAt: nullableDate,
        deliveredAt: nullableDate,
      })
      .nullable()
      .optional(),
    shippingAddress: z.object({ city: text(80), pincode: text(20) }).nullable().optional(),
    returns: z
      .array(z.object({ returnNumber: text(60), status: text(40), createdAt: nullableDate }))
      .max(50)
      .optional(),
  })
  .transform((o) => {
    const fulfillment = {
      carrier: o.fulfillment?.carrier ?? null,
      trackingNumber: o.fulfillment?.trackingNumber ?? null,
      trackingUrl: o.fulfillment?.trackingUrl ?? null,
      shippedAt: o.fulfillment?.shippedAt ?? null,
      deliveredAt: o.fulfillment?.deliveredAt ?? null,
    };
    const returns = o.returns ?? [];
    return {
      // Kept for the return rules (orders.eligibility looks at these).
      facts: { status: o.status, placedAt: o.placedAt, shippedAt: fulfillment.shippedAt, deliveredAt: fulfillment.deliveredAt },
      returns,
      view: {
        orderNumber: o.orderNumber,
        status: o.status,
        placedAt: o.placedAt,
        total: o.total,
        currency: o.currency,
        paymentStatus: o.paymentStatus,
        items: o.items,
        fulfillment,
        shippingAddress: o.shippingAddress ? { city: o.shippingAddress.city, pincode: o.shippingAddress.pincode } : null,
        canCancel: CANCELLABLE.has(o.status),
        returns,
      },
    };
  });

export type ParsedLiveOrder = z.infer<typeof orderSchema>;

const listSchema = z.object({ items: z.array(orderSchema).max(50) });
const returnSchema = z.object({ returnNumber: text(60), status: text(40) });

const UNAVAILABLE = "The store's order system isn't answering right now. Please try again in a moment.";

export interface LiveLookupSettings {
  configured: boolean;
  enabled: boolean;
  baseUrl: string | null;
  lastSuccessAt: Date | null;
  lastError: string | null;
}

/**
 * Live order lookup: a store keeps its orders in its own system, and Supportly asks it, with
 * signed requests, when a verified shopper asks about an order (docs/live-lookup.md).
 */
export function createLiveLookupService(db: Database, audit: AuditService) {
  const logger = createLogger('LiveLookup');

  async function row(store: Store) {
    const [found] = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.storeId, store.id), eq(integrations.kind, 'live_lookup')));
    return found ? { ...found, config: found.config as LiveLookupConfig } : null;
  }

  /** The store's live lookup, if it's switched on (otherwise orders come from Supportly's database). */
  async function activeFor(store: Store) {
    const found = await row(store);
    return found?.config.enabled ? found : null;
  }

  // --- settings (dashboard) ----------------------------------------------------------------

  function settingsView(found: Awaited<ReturnType<typeof row>>): LiveLookupSettings {
    return {
      configured: Boolean(found),
      enabled: found?.config.enabled ?? false,
      baseUrl: found?.config.baseUrl ?? null,
      lastSuccessAt: found?.lastSyncAt ?? null,
      lastError: found?.lastError ?? null,
    };
  }

  async function settings(store: Store) {
    return settingsView(await row(store));
  }

  /** Saves the address and switch. The first save creates the signing secret, returned once. */
  async function save(store: Store, by: StaffUser, input: { baseUrl: string; enabled: boolean }) {
    const baseUrl = normaliseBaseUrl(input.baseUrl);
    if (config().NODE_ENV === 'production' && !config().LIVE_LOOKUP_ALLOW_PRIVATE && !baseUrl.startsWith('https://')) {
      throw new BadRequestError('The address must start with https://');
    }
    const existing = await row(store);
    const secret = existing ? null : `whsec_${randomToken(32)}`;
    const next: LiveLookupConfig = {
      baseUrl,
      enabled: input.enabled,
      secretEncrypted: existing?.config.secretEncrypted ?? encrypt(secret!),
    };
    await db
      .insert(integrations)
      .values({ storeId: store.id, kind: 'live_lookup', config: next })
      .onConflictDoUpdate({ target: [integrations.storeId, integrations.kind], set: { config: next } });
    await audit.record({ storeId: store.id, actorType: 'user', actorId: by.id, action: 'live_lookup.saved', details: { baseUrl, enabled: input.enabled } });
    return { ...(await settings(store)), ...(secret ? { secret } : {}) };
  }

  /** A new signing secret, returned once; the old one stops working. */
  async function rotateSecret(store: Store, by: StaffUser) {
    const existing = await row(store);
    if (!existing) throw new NotFoundError('Live order lookup is not set up for this store.');
    const secret = `whsec_${randomToken(32)}`;
    await db
      .update(integrations)
      .set({ config: { ...existing.config, secretEncrypted: encrypt(secret) } })
      .where(eq(integrations.id, existing.id));
    await audit.record({ storeId: store.id, actorType: 'user', actorId: by.id, action: 'live_lookup.secret_rotated' });
    return { secret };
  }

  async function remove(store: Store, by: StaffUser): Promise<void> {
    await db.delete(integrations).where(and(eq(integrations.storeId, store.id), eq(integrations.kind, 'live_lookup')));
    await audit.record({ storeId: store.id, actorType: 'user', actorId: by.id, action: 'live_lookup.removed' });
  }

  /** Asks the store's API for a made-up shopper's orders: checks the address, the signature setup and the answer's shape. */
  async function test(store: Store) {
    const existing = await row(store);
    if (!existing) throw new NotFoundError('Live order lookup is not set up for this store.');
    const started = Date.now();
    try {
      const { status, data } = await call(existing, 'GET', `/orders?${new URLSearchParams({ email: 'connection-test@supportly.invalid', limit: '1' })}`);
      listSchema.parse(data);
      await recordResult(existing.id, null);
      return { ok: true, status, ms: Date.now() - started, error: null };
    } catch (error) {
      const message = describe(error);
      await recordResult(existing.id, message);
      return { ok: false, status: error instanceof OutboundError ? error.status : null, ms: Date.now() - started, error: message };
    }
  }

  // --- lookups (the AI's tools, the widget's verification) ----------------------------------

  type Active = NonNullable<Awaited<ReturnType<typeof activeFor>>>;

  async function listOrders(live: Active, email: string, limit: number): Promise<ParsedLiveOrder[]> {
    const data = await lookup(live, 'GET', `/orders?${new URLSearchParams({ email, limit: String(limit) })}`);
    return parseOr503(live, listSchema, data).items.slice(0, limit);
  }

  /** One order of this shopper; `NotFoundError` when the store says there's none. */
  async function getOrder(live: Active, orderNumber: string, email: string): Promise<ParsedLiveOrder> {
    const data = await lookup(live, 'GET', `/orders/${encodeURIComponent(orderNumber)}?${new URLSearchParams({ email })}`, undefined, {
      404: () => new NotFoundError(`No order #${orderNumber} was found for this shopper.`),
    });
    const order = parseOr503(live, orderSchema, data);
    // The store answered for a different order: treat it as not found rather than show it.
    if (order.view.orderNumber !== orderNumber) throw new NotFoundError(`No order #${orderNumber} was found for this shopper.`);
    return order;
  }

  async function cancelOrder(live: Active, orderNumber: string, email: string, reason: string): Promise<ParsedLiveOrder> {
    const data = await lookup(live, 'POST', `/orders/${encodeURIComponent(orderNumber)}/cancel`, { email, reason }, {
      404: () => new NotFoundError(`No order #${orderNumber} was found for this shopper.`),
      409: (m) => new AppException(409, 'cannot_cancel', m ?? `Order #${orderNumber} can't be cancelled now.`),
    });
    return parseOr503(live, orderSchema, data);
  }

  async function createReturn(live: Active, orderNumber: string, input: { email: string; reason: string; itemSkus: string[] | null }) {
    const data = await lookup(live, 'POST', `/orders/${encodeURIComponent(orderNumber)}/returns`, input, {
      404: () => new NotFoundError(`No order #${orderNumber} was found for this shopper.`),
      409: (m) => new AppException(409, 'not_eligible', m ?? 'The store did not accept this return.'),
      422: (m) => new AppException(422, 'unknown_items', m ?? "Some of these items aren't in the order."),
    });
    return parseOr503(live, returnSchema, data);
  }

  // --- plumbing ----------------------------------------------------------------------------

  function call(live: NonNullable<Awaited<ReturnType<typeof row>>>, method: 'GET' | 'POST', path: string, body?: unknown) {
    const production = config().NODE_ENV === 'production';
    return signedRequest({
      method,
      url: `${live.config.baseUrl}${path}`,
      body,
      secret: decrypt(live.config.secretEncrypted),
      allowPrivate: !production || config().LIVE_LOOKUP_ALLOW_PRIVATE,
      requireHttps: production && !config().LIVE_LOOKUP_ALLOW_PRIVATE,
    });
  }

  /** A call whose failures become what the shopper can be told; known store answers map through `expected`. */
  async function lookup(
    live: Active,
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    expected: Partial<Record<number, (storeMessage: string | null) => Error>> = {},
  ): Promise<unknown> {
    try {
      const { data } = await call(live, method, path, body);
      return data; // success is recorded once the answer passes validation (parseOr503)
    } catch (error) {
      if (error instanceof OutboundError && error.status !== null && expected[error.status]) {
        void recordResult(live.id, null); // the store answered: the connection works
        throw expected[error.status]!(error.storeMessage);
      }
      const message = describe(error);
      logger.warn(`store ${live.storeId}: ${method} ${path.split('?')[0]}: ${message}`);
      void recordResult(live.id, message);
      throw new AppException(503, 'store_unavailable', UNAVAILABLE);
    }
  }

  function parseOr503<S extends z.ZodType>(live: Active, schema: S, data: unknown): z.output<S> {
    const parsed = schema.safeParse(data);
    if (parsed.success) {
      void recordResult(live.id, null);
      return parsed.data;
    }
    const where = parsed.error.issues[0];
    const message = `The store's answer has an unexpected shape (${where?.path.join('.') || 'body'}: ${where?.message}).`;
    logger.warn(`store ${live.storeId}: ${message}`);
    void recordResult(live.id, message);
    throw new AppException(503, 'store_unavailable', UNAVAILABLE);
  }

  /** Last success (`lastSyncAt`) or the last error, for the dashboard. Best effort. */
  async function recordResult(id: string, error: string | null) {
    try {
      await db
        .update(integrations)
        .set(error ? { status: 'error', lastError: error.slice(0, 500) } : { status: 'connected', lastError: null, lastSyncAt: new Date() })
        .where(eq(integrations.id, id));
    } catch (e) {
      logger.warn(`could not record the lookup result: ${(e as Error).message}`);
    }
  }

  return { activeFor, settings, save, rotateSecret, remove, test, listOrders, getOrder, cancelOrder, createReturn };
}

export type LiveLookupService = ReturnType<typeof createLiveLookupService>;

function describe(error: unknown): string {
  if (error instanceof OutboundError) return error.storeMessage ? `${error.message} ${error.storeMessage}` : error.message;
  if (error instanceof z.ZodError) return `The store's answer has an unexpected shape (${error.issues[0]?.path.join('.')}: ${error.issues[0]?.message}).`;
  return (error as Error).message;
}

/** `https://shop.example.com/api/supportly/` → `https://shop.example.com/api/supportly`; 400 for anything unusable. */
function normaliseBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new BadRequestError('Enter the full address, starting with https://');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new BadRequestError('The address must start with https://');
  if (url.username || url.password) throw new BadRequestError('The address must not contain a user name or password.');
  if (url.search || url.hash) throw new BadRequestError('The address must not contain ? or #.');
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}
