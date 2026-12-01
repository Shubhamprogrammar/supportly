import { and, eq } from 'drizzle-orm';
import type { AuditService } from '../common/audit.service.js';
import type { Database } from '../db/database.js';
import { type Customer, orders as ordersTable, type Store } from '../db/schema.js';
import { AppException } from '../http/errors.js';
import type { LiveLookupService } from '../live-lookup/live-lookup.service.js';
import { normalise, type OrdersService } from './orders.service.js';
import { CANCELLABLE, shopperOrderView } from './views.js';

const NEXT_STEPS = 'Our team will confirm the pickup within 1 working day. The refund is processed after we receive the item.';

/**
 * Where a shopper's orders come from: Supportly's own database, or, when the store has turned on
 * live order lookup, the store's own system at the moment of asking. The AI's tools and the
 * widget's verification go through here, so they don't care which.
 *
 * The rules stay in Supportly either way: only a verified shopper, only orders placed with their
 * email, the store's allowed actions and return window.
 */
export function createOrderLookupService(db: Database, orders: OrdersService, live: LiveLookupService, audit: AuditService) {
  async function listForCustomer(store: Store, customer: Customer, limit: number) {
    const email = orders.requireVerified(customer);
    const source = await live.activeFor(store);
    if (source) return (await live.listOrders(source, email, limit)).map((o) => o.view);
    const rows = await orders.listForCustomer(store, customer, limit);
    return rows.map((r) => shopperOrderView(r.order, r.returns));
  }

  async function getForCustomer(store: Store, customer: Customer, orderNumber: string) {
    const email = orders.requireVerified(customer);
    const source = await live.activeFor(store);
    if (source) return (await live.getOrder(source, normalise(orderNumber), email)).view;
    const { order, returns } = await orders.getForCustomer(store, customer, orderNumber);
    return shopperOrderView(order, returns);
  }

  async function returnEligibility(store: Store, customer: Customer, orderNumber: string) {
    const email = orders.requireVerified(customer);
    const source = await live.activeFor(store);
    if (source) {
      const order = await live.getOrder(source, normalise(orderNumber), email);
      return { orderNumber: order.view.orderNumber, ...orders.eligibility(store, order.facts, order.returns) };
    }
    const { order, returns } = await orders.getForCustomer(store, customer, orderNumber);
    return { orderNumber: order.orderNumber, ...orders.eligibility(store, order, returns) };
  }

  /** The AI starts a return the shopper confirmed. */
  async function startReturn(
    store: Store,
    customer: Customer,
    orderNumber: string,
    input: { reason: string; itemSkus: string[] | null; conversationId: string | null },
  ) {
    const email = orders.requireVerified(customer);
    const source = await live.activeFor(store);
    if (!source) {
      const { order, returns } = await orders.getForCustomer(store, customer, orderNumber);
      const created = await orders.createReturn(store, order, returns, { ...input, createdBy: 'ai' });
      return { returnNumber: created.returnNumber, orderNumber: order.orderNumber, status: created.status, itemSkus: created.itemSkus, reason: created.reason, nextSteps: NEXT_STEPS };
    }
    const order = await live.getOrder(source, normalise(orderNumber), email);
    const check = orders.eligibility(store, order.facts, order.returns);
    if (!check.eligible) throw new AppException(409, 'not_eligible', check.reason ?? 'Not eligible for return.');
    const known = new Set(order.view.items.map((i) => i.sku));
    const unknown = (input.itemSkus ?? []).filter((s) => !known.has(s));
    if (unknown.length) throw new AppException(422, 'unknown_items', `These items aren't in the order: ${unknown.join(', ')}`);
    const created = await live.createReturn(source, order.view.orderNumber, { email, reason: input.reason, itemSkus: input.itemSkus });
    await audit.record({
      storeId: store.id, actorType: 'ai', action: 'return.created', targetType: 'order', targetId: order.view.orderNumber,
      details: { returnNumber: created.returnNumber, conversationId: input.conversationId, via: 'live_lookup' },
    });
    return { returnNumber: created.returnNumber, orderNumber: order.view.orderNumber, status: created.status, itemSkus: input.itemSkus, reason: input.reason, nextSteps: NEXT_STEPS };
  }

  /** The AI cancels an order the shopper confirmed. */
  async function cancel(store: Store, customer: Customer, orderNumber: string, input: { reason: string; conversationId: string | null }) {
    const email = orders.requireVerified(customer);
    const source = await live.activeFor(store);
    if (!source) {
      const { order } = await orders.getForCustomer(store, customer, orderNumber);
      return shopperOrderView(await orders.cancel(store, order, { reason: input.reason, by: 'ai', conversationId: input.conversationId }));
    }
    if (!store.aiSettings.allowedActions.includes('cancellations')) {
      throw new AppException(403, 'not_allowed', 'Cancellations are handled by the support team for this store.');
    }
    const order = await live.getOrder(source, normalise(orderNumber), email);
    if (!CANCELLABLE.has(order.view.status)) {
      throw new AppException(409, 'cannot_cancel', `Order #${order.view.orderNumber} can't be cancelled now (status: ${order.view.status}).`);
    }
    const updated = await live.cancelOrder(source, order.view.orderNumber, email, input.reason);
    await audit.record({
      storeId: store.id, actorType: 'ai', action: 'order.cancelled', targetType: 'order', targetId: order.view.orderNumber,
      details: { reason: input.reason, conversationId: input.conversationId, via: 'live_lookup' },
    });
    return updated.view;
  }

  /**
   * For the widget's one-time-code check: does this order number belong to this email?
   * Live lookup asks the store (the email isn't verified yet, so nothing is shown, only yes or no).
   */
  async function orderBelongsTo(store: Store, orderNumber: string, email: string): Promise<boolean> {
    const number = normalise(orderNumber);
    const source = await live.activeFor(store);
    if (source) {
      try {
        await live.getOrder(source, number, email);
        return true;
      } catch (error) {
        if ((error as { status?: number }).status === 404) return false;
        throw error;
      }
    }
    const [order] = await db
      .select({ id: ordersTable.id })
      .from(ordersTable)
      .where(and(eq(ordersTable.storeId, store.id), eq(ordersTable.orderNumber, number), eq(ordersTable.customerEmail, email)));
    return Boolean(order);
  }

  return { listForCustomer, getForCustomer, returnEligibility, startReturn, cancel, orderBelongsTo };
}

export type OrderLookupService = ReturnType<typeof createOrderLookupService>;
