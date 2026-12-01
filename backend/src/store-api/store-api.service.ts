import { and, count, desc, eq, gte, ilike, isNotNull, or, sql } from 'drizzle-orm';
import type { StaffUser } from '../auth/auth.types.js';
import type { CatalogService } from '../catalog/catalog.service.js';
import type { OrdersService } from '../catalog/orders.service.js';
import type { AuditService } from '../common/audit.service.js';
import { randomToken, safeEqual, sha256 } from '../common/crypto.js';
import { type Database, isUniqueViolation } from '../db/database.js';
import {
  type Address,
  integrations,
  type Order,
  type OrderItem,
  orders,
  type Product,
  products,
  type Store,
  type StoreApiConfig,
  stores,
} from '../db/schema.js';
import { AppException, NotFoundError, UnauthorizedError } from '../http/errors.js';

const KEY_PATTERN = /^sk_[A-Za-z0-9_-]{43}$/;

export interface OrderRequest {
  customer: { email: string; name: string; phone?: string };
  items: Array<{ sku: string; quantity: number }>;
  shippingAddress: Address;
  paymentMethod: 'cod' | 'prepaid';
}

const like = (s: string) => `%${s.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;

/**
 * The Store API: a custom website's server reads the catalogue and places orders with a
 * per-store secret key (docs/store-api.md). Keys are stored as SHA-256 hashes only.
 */
export function createStoreApiService(db: Database, catalog: CatalogService, ordersService: OrdersService, audit: AuditService) {
  // --- keys -------------------------------------------------------------------------------

  /** The store a key belongs to; 401 for anything else. */
  async function authenticate(key: string | undefined): Promise<Store> {
    if (!key || !KEY_PATTERN.test(key)) throw new UnauthorizedError('Invalid Store API key.');
    const hash = sha256(key);
    const [row] = await db
      .select({ store: stores, config: integrations.config })
      .from(integrations)
      .innerJoin(stores, eq(stores.id, integrations.storeId))
      .where(and(eq(integrations.kind, 'store_api'), sql`${integrations.config}->>'keyHash' = ${hash}`));
    // The hash lookup already matched; the constant-time compare keeps it honest if the query changes.
    if (!row || !safeEqual((row.config as StoreApiConfig).keyHash, hash)) throw new UnauthorizedError('Invalid Store API key.');
    return row.store;
  }

  /** Whether the store has a key (never the key itself). */
  async function keyStatus(store: Store) {
    const [row] = await db
      .select()
      .from(integrations)
      .where(and(eq(integrations.storeId, store.id), eq(integrations.kind, 'store_api')));
    if (!row) return { enabled: false as const };
    return { enabled: true as const, keyPrefix: (row.config as StoreApiConfig).keyPrefix, createdAt: row.createdAt };
  }

  /** A new key, returned once. Replaces (revokes) the previous one. */
  async function createKey(store: Store, by: StaffUser) {
    const key = `sk_${randomToken(32)}`;
    const config: StoreApiConfig = { keyHash: sha256(key), keyPrefix: key.slice(0, 7), createdBy: by.id };
    const createdAt = new Date();
    await db
      .insert(integrations)
      .values({ storeId: store.id, kind: 'store_api', config, createdAt })
      .onConflictDoUpdate({ target: [integrations.storeId, integrations.kind], set: { config, status: 'connected', createdAt, lastError: null } });
    await audit.record({ storeId: store.id, actorType: 'user', actorId: by.id, action: 'store_api.key_created', details: { keyPrefix: config.keyPrefix } });
    return { key, keyPrefix: config.keyPrefix, createdAt };
  }

  async function revokeKey(store: Store, by: StaffUser): Promise<void> {
    await db.delete(integrations).where(and(eq(integrations.storeId, store.id), eq(integrations.kind, 'store_api')));
    await audit.record({ storeId: store.id, actorType: 'user', actorId: by.id, action: 'store_api.key_revoked' });
  }

  // --- catalogue --------------------------------------------------------------------------

  async function listProducts(store: Store, filter: { q?: string; category?: string; limit: number }) {
    const conditions = [eq(products.storeId, store.id), eq(products.active, true)];
    if (filter.category) conditions.push(eq(products.category, filter.category));
    if (filter.q) {
      const search = or(ilike(products.title, like(filter.q)), ilike(products.sku, like(filter.q)), ilike(products.category, like(filter.q)));
      if (search) conditions.push(search);
    }
    return db.select().from(products).where(and(...conditions)).orderBy(products.title).limit(filter.limit);
  }

  async function getProduct(store: Store, sku: string): Promise<Product> {
    const [product] = await db
      .select()
      .from(products)
      .where(and(eq(products.storeId, store.id), eq(products.sku, sku), eq(products.active, true)));
    if (!product) throw new NotFoundError('Product not found.');
    return product;
  }

  async function categories(store: Store) {
    return db
      .select({ name: sql<string>`${products.category}`, count: count() })
      .from(products)
      .where(and(eq(products.storeId, store.id), eq(products.active, true), isNotNull(products.category)))
      .groupBy(products.category)
      .orderBy(products.category);
  }

  // --- orders -----------------------------------------------------------------------------

  /**
   * Places an order: prices and titles from the catalogue, stock reserved atomically (all lines
   * or none), the store's next order number. 400 `unknown_product`, 409 `out_of_stock`.
   */
  async function placeOrder(store: Store, input: OrderRequest): Promise<Order> {
    const email = input.customer.email.trim().toLowerCase();
    const customer = await catalog.customerForEmail(store, email, input.customer.name);
    // The same SKU on two lines counts once, with the quantities added.
    const wanted = new Map<string, number>();
    for (const item of input.items) wanted.set(item.sku, (wanted.get(item.sku) ?? 0) + item.quantity);

    for (let attempt = 1; ; attempt++) {
      try {
        return await db.transaction(async (tx) => {
          const lines: OrderItem[] = [];
          for (const [sku, quantity] of wanted) {
            const [product] = await tx
              .select()
              .from(products)
              .where(and(eq(products.storeId, store.id), eq(products.sku, sku), eq(products.active, true)));
            if (!product) throw new AppException(400, 'unknown_product', `There is no product with SKU ${sku}.`, { sku });
            const [reserved] = await tx
              .update(products)
              .set({ stock: sql`${products.stock} - ${quantity}`, updatedAt: new Date() })
              .where(and(eq(products.id, product.id), gte(products.stock, quantity)))
              .returning({ id: products.id });
            if (!reserved) {
              const message = product.stock > 0 ? `Only ${product.stock} of ${product.title} left.` : `${product.title} is out of stock.`;
              throw new AppException(409, 'out_of_stock', message, { sku, available: product.stock });
            }
            lines.push({ sku, title: product.title, quantity, priceMinor: product.priceMinor });
          }
          const [{ last }] = await tx
            .select({ last: sql<string | null>`max(${orders.orderNumber}::bigint)` })
            .from(orders)
            .where(and(eq(orders.storeId, store.id), sql`${orders.orderNumber} ~ '^[0-9]{1,15}$'`));
          const [order] = await tx
            .insert(orders)
            .values({
              storeId: store.id,
              customerId: customer.id,
              customerEmail: email,
              orderNumber: String(Number(last ?? 1000) + 1),
              status: 'confirmed',
              paymentStatus: input.paymentMethod === 'cod' ? 'cod' : 'paid',
              totalMinor: lines.reduce((sum, l) => sum + l.priceMinor * l.quantity, 0),
              currency: store.currency,
              items: lines,
              shippingAddress: input.shippingAddress,
            })
            .returning();
          return order;
        });
      } catch (error) {
        // Two orders took the same number at once: the loser tries the next one.
        if (isUniqueViolation(error) && attempt < 5) continue;
        throw error;
      }
    }
  }

  /** A customer's orders with their returns, newest first. */
  async function ordersFor(store: Store, email: string) {
    const rows = await db
      .select()
      .from(orders)
      .where(and(eq(orders.storeId, store.id), eq(orders.customerEmail, email.trim().toLowerCase())))
      .orderBy(desc(orders.placedAt))
      .limit(50);
    const returns = await catalog.returnsForOrders(rows.map((o) => o.id));
    return rows.map((order) => ({ order, returns: returns.filter((r) => r.orderId === order.id) }));
  }

  /** One order, only if it was placed with `email` (otherwise "not found", revealing nothing). */
  async function orderFor(store: Store, orderNumber: string, email: string) {
    const [order] = await db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.storeId, store.id),
          eq(orders.orderNumber, orderNumber.trim().replace(/^#/, '')),
          eq(orders.customerEmail, email.trim().toLowerCase()),
        ),
      );
    if (!order) throw new NotFoundError('Order not found.');
    return { order, returns: await catalog.returnsForOrders([order.id]) };
  }

  /** The store's website cancels an order for its shopper (only while it hasn't shipped). */
  async function cancelOrder(store: Store, orderNumber: string, email: string, reason: string) {
    const { order } = await orderFor(store, orderNumber, email);
    return ordersService.cancel(store, order, { reason, by: 'customer' });
  }

  /** The store's website asks for a return for its shopper (the store's return rules apply). */
  async function requestReturn(store: Store, orderNumber: string, email: string, input: { reason: string; itemSkus: string[] | null }) {
    const { order, returns } = await orderFor(store, orderNumber, email);
    return ordersService.createReturn(store, order, returns, { ...input, conversationId: null, createdBy: 'customer' });
  }

  return { authenticate, keyStatus, createKey, revokeKey, listProducts, getProduct, categories, placeOrder, ordersFor, orderFor, cancelOrder, requestReturn };
}

export type StoreApiService = ReturnType<typeof createStoreApiService>;
