import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { AuditService } from '../common/audit.service.js';
import { AppException } from '../common/http-error.filter.js';
import { type Database, isUniqueViolation } from '../db/database.js';
import {
  type Actor,
  type Customer,
  type Order,
  type OrderStatus,
  orders,
  returnRequests,
  type ReturnStatus,
  type Store,
} from '../db/schema.js';
import { CANCELLABLE } from './views.js';

const RETURNABLE = new Set(['delivered', 'shipped']);

/**
 * Order rules shared by the dashboard, the AI's tools (internal API) and the widget.
 *
 * Privacy: a shopper sees an order only when they're verified and the order was
 * placed with their verified email. Anyone else gets "not found", never "not yours".
 */
@Injectable()
export class OrdersService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  /** Throws 403 `verification_required` for an unverified shopper. */
  requireVerified(customer: Customer): string {
    if (!customer.emailVerifiedAt || !customer.email) {
      throw new AppException(403, 'verification_required', 'The shopper needs to verify their identity first.');
    }
    return customer.email;
  }

  async listForCustomer(store: Store, customer: Customer, limit: number) {
    const email = this.requireVerified(customer);
    const rows = await this.db
      .select()
      .from(orders)
      .where(and(eq(orders.storeId, store.id), eq(orders.customerEmail, email)))
      .orderBy(desc(orders.placedAt))
      .limit(limit);
    return this.withReturns(rows);
  }

  async getForCustomer(store: Store, customer: Customer, orderNumber: string) {
    const email = this.requireVerified(customer);
    const [order] = await this.db
      .select()
      .from(orders)
      .where(
        and(eq(orders.storeId, store.id), eq(orders.orderNumber, normalise(orderNumber)), eq(orders.customerEmail, email)),
      );
    if (!order) throw new NotFoundException(`No order #${normalise(orderNumber)} was found for this shopper.`);
    const [withReturns] = await this.withReturns([order]);
    return withReturns;
  }

  async withReturns(rows: Order[]) {
    if (!rows.length) return [];
    const all = await this.db
      .select()
      .from(returnRequests)
      .where(inArray(returnRequests.orderId, rows.map((o) => o.id)));
    return rows.map((order) => ({ order, returns: all.filter((r) => r.orderId === order.id) }));
  }

  eligibility(store: Store, order: Order, existing: { status: ReturnStatus }[]) {
    if (!store.aiSettings.allowedActions.includes('returns')) {
      return { eligible: false, reason: 'Returns are handled by the support team for this store.', deadline: null };
    }
    if (existing.some((r) => r.status !== 'rejected')) {
      return { eligible: false, reason: 'A return has already been requested for this order.', deadline: null };
    }
    if (!RETURNABLE.has(order.status)) {
      return {
        eligible: false,
        reason:
          order.status === 'cancelled'
            ? 'This order was cancelled.'
            : `Returns open once the order has been delivered (it is ${order.status}).`,
        deadline: null,
      };
    }
    const from = order.deliveredAt ?? order.shippedAt ?? order.placedAt;
    const deadline = new Date(from.getTime() + store.returnWindowDays * 86_400_000);
    if (deadline < new Date()) {
      return {
        eligible: false,
        reason: `The ${store.returnWindowDays}-day return window ended on ${deadline.toISOString().slice(0, 10)}.`,
        deadline: deadline.toISOString(),
      };
    }
    return { eligible: true, reason: null, deadline: deadline.toISOString(), windowDays: store.returnWindowDays };
  }

  async createReturn(
    store: Store,
    order: Order,
    existing: { status: ReturnStatus }[],
    input: { reason: string; itemSkus: string[] | null; conversationId: string | null; createdBy: Actor; actorId?: string },
  ) {
    const check = this.eligibility(store, order, existing);
    if (!check.eligible) throw new AppException(409, 'not_eligible', check.reason ?? 'Not eligible for return.');
    const known = new Set(order.items.map((i) => i.sku));
    const unknown = (input.itemSkus ?? []).filter((s) => !known.has(s));
    if (unknown.length) throw new AppException(422, 'unknown_items', `These items aren't in the order: ${unknown.join(', ')}`);

    for (let attempt = 0; attempt < 3; attempt++) {
      const returnNumber = `R-${order.orderNumber}${attempt ? `-${attempt + 1}` : ''}`;
      try {
        const [created] = await this.db
          .insert(returnRequests)
          .values({
            storeId: store.id,
            orderId: order.id,
            returnNumber,
            itemSkus: input.itemSkus,
            reason: input.reason,
            createdBy: input.createdBy,
            conversationId: input.conversationId,
          })
          .returning();
        await this.audit.record({
          storeId: store.id,
          actorType: input.createdBy,
          actorId: input.actorId,
          action: 'return.created',
          targetType: 'order',
          targetId: order.orderNumber,
          details: { returnNumber, conversationId: input.conversationId },
        });
        return created;
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }
    throw new ConflictException('Could not create the return. Please try again.');
  }

  async cancel(store: Store, order: Order, input: { reason: string; by: Actor; actorId?: string; conversationId?: string | null }) {
    if (input.by === 'ai' && !store.aiSettings.allowedActions.includes('cancellations')) {
      throw new AppException(403, 'not_allowed', 'Cancellations are handled by the support team for this store.');
    }
    const [updated] = await this.db
      .update(orders)
      .set({ status: 'cancelled', cancelledAt: new Date() })
      // Conditional: a concurrent shipment can't be cancelled after the fact.
      .where(and(eq(orders.id, order.id), inArray(orders.status, [...CANCELLABLE] as OrderStatus[])))
      .returning();
    if (!updated) {
      throw new AppException(409, 'cannot_cancel', `Order #${order.orderNumber} can't be cancelled now (status: ${order.status}).`);
    }
    await this.audit.record({
      storeId: store.id,
      actorType: input.by,
      actorId: input.actorId,
      action: 'order.cancelled',
      targetType: 'order',
      targetId: order.orderNumber,
      details: { reason: input.reason, conversationId: input.conversationId ?? null },
    });
    return updated;
  }
}

export function normalise(orderNumber: string): string {
  return orderNumber.trim().replace(/^#/, '');
}
