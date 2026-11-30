import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, ilike, inArray, lte, or, type SQL, sql } from 'drizzle-orm';
import { type Database, isUniqueViolation } from '../db/database.js';
import {
  type Address,
  customers,
  type OrderItem,
  type OrderStatus,
  orders,
  type PaymentStatus,
  products,
  returnRequests,
  type ReturnStatus,
  type Store,
} from '../db/schema.js';
import { parseCsv } from './csv.js';
import { toMinor } from './views.js';

export interface ProductInput {
  sku: string;
  title: string;
  description?: string;
  category?: string | null;
  price: number;
  stock?: number;
  url?: string | null;
  imageUrl?: string | null;
  active?: boolean;
}

export interface OrderInput {
  orderNumber: string;
  customerEmail: string;
  customerName?: string;
  status?: OrderStatus;
  paymentStatus?: PaymentStatus;
  items: Array<{ sku: string; title: string; quantity: number; price: number }>;
  shippingAddress?: Address | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  trackingUrl?: string | null;
  placedAt?: Date;
}

const like = (s: string) => `%${s.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;

/** Products, orders and customers as the dashboard (and imports) manage them. */
@Injectable()
export class CatalogService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  // --- products ---------------------------------------------------------------------

  async listProducts(store: Store, q?: string) {
    const filter = q ? or(ilike(products.title, like(q)), ilike(products.sku, like(q)), ilike(products.category, like(q))) : undefined;
    return this.db
      .select()
      .from(products)
      .where(and(eq(products.storeId, store.id), filter))
      .orderBy(products.title)
      .limit(500);
  }

  /**
   * Shopper-facing search for the AI: every word of the query is matched against
   * title, SKU, category and description; products matching more words rank first.
   */
  async searchProducts(store: Store, query: string, limit: number, maxPrice?: number) {
    const words = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}-]{2,}/gu) ?? [])].slice(0, 8);
    if (!words.length) return [];
    const hits = words.map(
      (w) =>
        sql`(case when ${products.title} ilike ${like(w)} then 3 else 0 end
           + case when ${products.sku} ilike ${like(w)} then 3 else 0 end
           + case when ${products.category} ilike ${like(w)} then 2 else 0 end
           + case when ${products.description} ilike ${like(w)} then 1 else 0 end)`,
    );
    const score = sql<number>`(${sql.join(hits, sql` + `)})`;
    const conditions: SQL[] = [eq(products.storeId, store.id), eq(products.active, true), sql`${score} > 0`];
    if (maxPrice !== undefined) conditions.push(lte(products.priceMinor, toMinor(maxPrice)));
    return this.db
      .select()
      .from(products)
      .where(and(...conditions))
      .orderBy(desc(score), desc(sql`${products.stock} > 0`), products.title)
      .limit(limit);
  }

  async getProduct(store: Store, id: string) {
    const [product] = await this.db.select().from(products).where(and(eq(products.id, id), eq(products.storeId, store.id)));
    if (!product) throw new NotFoundException('Product not found.');
    return product;
  }

  private productValues(store: Store, p: ProductInput) {
    return {
      storeId: store.id,
      sku: p.sku,
      title: p.title,
      description: p.description ?? '',
      category: p.category ?? null,
      priceMinor: toMinor(p.price),
      stock: p.stock ?? 0,
      url: p.url ?? null,
      imageUrl: p.imageUrl ?? null,
      active: p.active ?? true,
    };
  }

  async createProduct(store: Store, input: ProductInput) {
    try {
      const [product] = await this.db.insert(products).values(this.productValues(store, input)).returning();
      return product;
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(`A product with SKU ${input.sku} already exists.`);
      throw error;
    }
  }

  async updateProduct(store: Store, id: string, input: Partial<ProductInput>) {
    const changes: Record<string, unknown> = { ...input };
    if (input.price !== undefined) {
      changes.priceMinor = toMinor(input.price);
      delete changes.price;
    }
    try {
      const [product] = await this.db
        .update(products)
        .set(changes)
        .where(and(eq(products.id, id), eq(products.storeId, store.id)))
        .returning();
      if (!product) throw new NotFoundException('Product not found.');
      return product;
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(`A product with SKU ${input.sku} already exists.`);
      throw error;
    }
  }

  async deleteProduct(store: Store, id: string) {
    const deleted = await this.db.delete(products).where(and(eq(products.id, id), eq(products.storeId, store.id))).returning();
    if (!deleted.length) throw new NotFoundException('Product not found.');
  }

  /** Insert or update by SKU. Returns how many rows were written. */
  async upsertProducts(store: Store, items: ProductInput[]) {
    if (!items.length) return 0;
    const rows = items.map((p) => this.productValues(store, p));
    await this.db
      .insert(products)
      .values(rows)
      .onConflictDoUpdate({
        target: [products.storeId, products.sku],
        set: {
          title: sql`excluded.title`,
          description: sql`excluded.description`,
          category: sql`excluded.category`,
          priceMinor: sql`excluded.price_minor`,
          stock: sql`excluded.stock`,
          url: sql`excluded.url`,
          imageUrl: sql`excluded.image_url`,
          active: sql`excluded.active`,
        },
      });
    return rows.length;
  }

  /** CSV columns: sku,title,price[,description,category,stock,url,image_url,active]. */
  async importProductsCsv(store: Store, csv: string) {
    const { rows, errors } = parseRows(csv, ['sku', 'title', 'price'], (r, line) => {
      const price = Number(r.price);
      if (!Number.isFinite(price) || price < 0) throw new Error(`line ${line}: price must be a number`);
      return {
        sku: r.sku,
        title: r.title,
        price,
        description: r.description ?? '',
        category: r.category || null,
        stock: r.stock ? Math.max(0, Math.trunc(Number(r.stock)) || 0) : 0,
        url: r.url || null,
        imageUrl: r.image_url || null,
        active: r.active ? !['false', '0', 'no'].includes(r.active.toLowerCase()) : true,
      } satisfies ProductInput;
    });
    const imported = await this.upsertProducts(store, rows);
    return { imported, errors };
  }

  // --- customers ----------------------------------------------------------------------

  /** The store's customer with this email, created if needed (imports, orders). */
  async customerForEmail(store: Store, email: string, name?: string | null) {
    const normalised = email.trim().toLowerCase();
    const [existing] = await this.db
      .select()
      .from(customers)
      .where(and(eq(customers.storeId, store.id), eq(customers.email, normalised)))
      .orderBy(customers.createdAt)
      .limit(1);
    if (existing) return existing;
    const [created] = await this.db
      .insert(customers)
      .values({ storeId: store.id, email: normalised, name: name ?? null })
      .returning();
    return created;
  }

  async listCustomers(store: Store, q?: string) {
    const filter = q ? or(ilike(customers.email, like(q)), ilike(customers.name, like(q))) : undefined;
    return this.db
      .select()
      .from(customers)
      .where(and(eq(customers.storeId, store.id), filter))
      .orderBy(desc(customers.lastSeenAt), desc(customers.createdAt))
      .limit(200);
  }

  async getCustomer(store: Store, id: string) {
    const [customer] = await this.db.select().from(customers).where(and(eq(customers.id, id), eq(customers.storeId, store.id)));
    if (!customer) throw new NotFoundException('Customer not found.');
    return customer;
  }

  // --- orders -------------------------------------------------------------------------

  async listOrders(store: Store, filters: { q?: string; status?: OrderStatus; email?: string }) {
    const conditions: (SQL | undefined)[] = [eq(orders.storeId, store.id)];
    if (filters.status) conditions.push(eq(orders.status, filters.status));
    if (filters.email) conditions.push(eq(orders.customerEmail, filters.email.toLowerCase()));
    if (filters.q) conditions.push(or(ilike(orders.orderNumber, like(filters.q)), ilike(orders.customerEmail, like(filters.q))));
    return this.db.select().from(orders).where(and(...conditions)).orderBy(desc(orders.placedAt)).limit(200);
  }

  async getOrder(store: Store, id: string) {
    const [order] = await this.db.select().from(orders).where(and(eq(orders.id, id), eq(orders.storeId, store.id)));
    if (!order) throw new NotFoundException('Order not found.');
    return order;
  }

  async createOrder(store: Store, input: OrderInput) {
    const customer = await this.customerForEmail(store, input.customerEmail, input.customerName);
    const items: OrderItem[] = input.items.map((i) => ({
      sku: i.sku,
      title: i.title,
      quantity: i.quantity,
      priceMinor: toMinor(i.price),
    }));
    const status = input.status ?? 'confirmed';
    const now = new Date();
    try {
      const [order] = await this.db
        .insert(orders)
        .values({
          storeId: store.id,
          customerId: customer.id,
          customerEmail: customer.email!,
          orderNumber: input.orderNumber.replace(/^#/, ''),
          status,
          paymentStatus: input.paymentStatus ?? 'paid',
          totalMinor: items.reduce((sum, i) => sum + i.priceMinor * i.quantity, 0),
          currency: store.currency,
          items,
          shippingAddress: input.shippingAddress ?? null,
          carrier: input.carrier ?? null,
          trackingNumber: input.trackingNumber ?? null,
          trackingUrl: input.trackingUrl ?? null,
          placedAt: input.placedAt ?? now,
          shippedAt: ['shipped', 'delivered'].includes(status) ? now : null,
          deliveredAt: status === 'delivered' ? now : null,
        })
        .returning();
      return order;
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException(`Order #${input.orderNumber} already exists.`);
      throw error;
    }
  }

  /** Staff edits: status (with its timestamp), tracking. */
  async updateOrder(
    store: Store,
    id: string,
    input: { status?: OrderStatus; paymentStatus?: PaymentStatus; carrier?: string | null; trackingNumber?: string | null; trackingUrl?: string | null },
  ) {
    const changes: Record<string, unknown> = { ...input };
    const now = new Date();
    if (input.status === 'shipped') changes.shippedAt = now;
    if (input.status === 'delivered') changes.deliveredAt = now;
    if (input.status === 'cancelled') changes.cancelledAt = now;
    const [order] = await this.db
      .update(orders)
      .set(changes)
      .where(and(eq(orders.id, id), eq(orders.storeId, store.id)))
      .returning();
    if (!order) throw new NotFoundException('Order not found.');
    return order;
  }

  /** CSV columns: order_number,email,sku,title,quantity,price[,name,status,carrier,tracking_number,city,pincode,placed_at]. One row per item. */
  async importOrdersCsv(store: Store, csv: string) {
    const { rows, errors } = parseRows(csv, ['order_number', 'email', 'sku', 'title', 'quantity', 'price'], (r) => r);
    const grouped = new Map<string, typeof rows>();
    for (const row of rows) grouped.set(row.order_number, [...(grouped.get(row.order_number) ?? []), row]);
    let imported = 0;
    for (const [number, lines] of grouped) {
      const first = lines[0];
      try {
        await this.createOrder(store, {
          orderNumber: number,
          customerEmail: first.email,
          customerName: first.name,
          status: (first.status as OrderStatus) || 'confirmed',
          items: lines.map((l) => ({ sku: l.sku, title: l.title, quantity: Number(l.quantity) || 1, price: Number(l.price) || 0 })),
          carrier: first.carrier || null,
          trackingNumber: first.tracking_number || null,
          shippingAddress: first.city ? { city: first.city, pincode: first.pincode ?? '' } : null,
          placedAt: first.placed_at ? new Date(first.placed_at) : undefined,
        });
        imported++;
      } catch (error) {
        errors.push(`order ${number}: ${(error as Error).message}`);
      }
    }
    return { imported, errors };
  }

  // --- returns ------------------------------------------------------------------------

  async listReturns(store: Store, status?: ReturnStatus) {
    return this.db
      .select({ ret: returnRequests, orderNumber: orders.orderNumber, customerEmail: orders.customerEmail })
      .from(returnRequests)
      .innerJoin(orders, eq(orders.id, returnRequests.orderId))
      .where(and(eq(returnRequests.storeId, store.id), status ? eq(returnRequests.status, status) : undefined))
      .orderBy(desc(returnRequests.createdAt))
      .limit(200);
  }

  async updateReturn(store: Store, id: string, status: ReturnStatus) {
    const [updated] = await this.db
      .update(returnRequests)
      .set({ status })
      .where(and(eq(returnRequests.id, id), eq(returnRequests.storeId, store.id)))
      .returning();
    if (!updated) throw new NotFoundException('Return not found.');
    if (status === 'refunded') {
      await this.db.update(orders).set({ status: 'returned', paymentStatus: 'refunded' }).where(eq(orders.id, updated.orderId));
    }
    return updated;
  }

  async returnsForOrders(orderIds: string[]) {
    if (!orderIds.length) return [];
    return this.db.select().from(returnRequests).where(inArray(returnRequests.orderId, orderIds));
  }
}

function parseRows<T>(
  csv: string,
  required: string[],
  map: (row: Record<string, string>, line: number) => T,
): { rows: T[]; errors: string[] } {
  const table = parseCsv(csv);
  const [header, ...body] = table;
  if (!header) return { rows: [], errors: ['The file is empty.'] };
  const columns = header.map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  const missing = required.filter((r) => !columns.includes(r));
  if (missing.length) return { rows: [], errors: [`Missing columns: ${missing.join(', ')}`] };
  const rows: T[] = [];
  const errors: string[] = [];
  body.slice(0, 5000).forEach((cells, index) => {
    if (cells.every((c) => !c.trim())) return;
    const record: Record<string, string> = {};
    columns.forEach((c, i) => (record[c] = (cells[i] ?? '').trim()));
    const line = index + 2;
    const empty = required.filter((r) => !record[r]);
    if (empty.length) {
      errors.push(`line ${line}: missing ${empty.join(', ')}`);
      return;
    }
    try {
      rows.push(map(record, line));
    } catch (error) {
      errors.push((error as Error).message);
    }
  });
  return { rows, errors: errors.slice(0, 50) };
}
