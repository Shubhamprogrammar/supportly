import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { SkipThrottle } from '@nestjs/throttler';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { CatalogService } from '../catalog/catalog.service.js';
import { normalise, OrdersService } from '../catalog/orders.service.js';
import { productView, shopperOrderView } from '../catalog/views.js';
import { ConversationsService } from '../conversations/conversations.service.js';
import type { Database } from '../db/database.js';
import { customers, type Store, stores } from '../db/schema.js';
import { InternalKeyGuard } from './internal-key.guard.js';

const uuid = z.uuid();
const orderNumber = z.string().trim().min(1).max(40).transform(normalise);
const summarySchema = z
  .object({
    issue: z.string().max(1000),
    attempted: z.string().max(1000),
    order_numbers: z.array(z.string().max(40)).max(10),
    sentiment: z.string().max(40),
    next_step: z.string().max(1000),
    language: z.string().max(40),
  })
  .nullable()
  .default(null);

/**
 * The API the Python AI service calls while answering a shopper (its tools).
 * Answers are what the shopper may see: order details only for a verified shopper,
 * and only orders placed with their verified email.
 */
@Public()
@SkipThrottle()
@UseGuards(InternalKeyGuard)
@Controller('internal/stores/:storeId')
export class InternalController {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly catalog: CatalogService,
    private readonly orders: OrdersService,
    private readonly conversations: ConversationsService,
  ) {}

  private async store(id: string): Promise<Store> {
    if (!uuid.safeParse(id).success) throw new NotFoundException('Store not found.');
    const [store] = await this.db.select().from(stores).where(eq(stores.id, id));
    if (!store) throw new NotFoundException('Store not found.');
    return store;
  }

  private async customer(store: Store, id: string) {
    if (!uuid.safeParse(id).success) throw new NotFoundException('Customer not found.');
    const [customer] = await this.db.select().from(customers).where(and(eq(customers.id, id), eq(customers.storeId, store.id)));
    if (!customer) throw new NotFoundException('Customer not found.');
    return customer;
  }

  @Get('ai-config')
  async aiConfig(@Param('storeId') storeId: string) {
    const store = await this.store(storeId);
    const ai = store.aiSettings;
    return {
      storeId: store.id,
      storeName: store.name,
      assistantName: ai.assistantName,
      tone: ai.tone,
      websiteUrl: store.websiteUrl,
      supportEmail: store.supportEmail,
      currency: store.currency,
      timezone: store.timezone,
      customInstructions: ai.customInstructions,
      bannedTopics: ai.bannedTopics,
      allowedActions: ai.allowedActions,
      handoffEnabled: ai.handoffEnabled,
      memoryEnabled: ai.memoryEnabled,
      businessHours: ai.businessHours,
    };
  }

  @Get('products/search')
  async searchProducts(
    @Param('storeId') storeId: string,
    @Query({ schema: z.object({ q: z.string().trim().min(1).max(200), limit: z.coerce.number().int().min(1).max(10).default(5), maxPrice: z.coerce.number().min(0).optional() }) })
    query: { q: string; limit: number; maxPrice?: number },
  ) {
    const store = await this.store(storeId);
    const rows = await this.catalog.searchProducts(store, query.q, query.limit, query.maxPrice);
    return { items: rows.map((p) => ({ ...productView(p), currency: store.currency })) };
  }

  @Get('customers/:customerId/orders')
  async listOrders(
    @Param('storeId') storeId: string,
    @Param('customerId') customerId: string,
    @Query('limit', { schema: z.coerce.number().int().min(1).max(10).default(5) }) limit: number,
  ) {
    const store = await this.store(storeId);
    const rows = await this.orders.listForCustomer(store, await this.customer(store, customerId), limit);
    return { items: rows.map((r) => shopperOrderView(r.order, r.returns)) };
  }

  @Get('customers/:customerId/orders/:orderNumber')
  async getOrder(
    @Param('storeId') storeId: string,
    @Param('customerId') customerId: string,
    @Param('orderNumber', { schema: orderNumber }) number: string,
  ) {
    const store = await this.store(storeId);
    const { order, returns } = await this.orders.getForCustomer(store, await this.customer(store, customerId), number);
    return shopperOrderView(order, returns);
  }

  @Get('customers/:customerId/orders/:orderNumber/return-eligibility')
  async eligibility(
    @Param('storeId') storeId: string,
    @Param('customerId') customerId: string,
    @Param('orderNumber', { schema: orderNumber }) number: string,
  ) {
    const store = await this.store(storeId);
    const { order, returns } = await this.orders.getForCustomer(store, await this.customer(store, customerId), number);
    return { orderNumber: order.orderNumber, ...this.orders.eligibility(store, order, returns) };
  }

  @Post('customers/:customerId/orders/:orderNumber/returns')
  async createReturn(
    @Param('storeId') storeId: string,
    @Param('customerId') customerId: string,
    @Param('orderNumber', { schema: orderNumber }) number: string,
    @Body({ schema: z.object({ reason: z.string().trim().min(1).max(500), itemSkus: z.array(z.string().max(64)).max(50).nullable().default(null), conversationId: uuid.nullable().default(null) }) })
    body: { reason: string; itemSkus: string[] | null; conversationId: string | null },
  ) {
    const store = await this.store(storeId);
    const customer = await this.customer(store, customerId);
    const { order, returns } = await this.orders.getForCustomer(store, customer, number);
    const created = await this.orders.createReturn(store, order, returns, { ...body, createdBy: 'ai' });
    return {
      returnNumber: created.returnNumber,
      orderNumber: order.orderNumber,
      status: created.status,
      itemSkus: created.itemSkus,
      reason: created.reason,
      nextSteps: 'Our team will confirm the pickup within 1 working day. The refund is processed after we receive the item.',
    };
  }

  @Post('customers/:customerId/orders/:orderNumber/cancel')
  @HttpCode(200)
  async cancel(
    @Param('storeId') storeId: string,
    @Param('customerId') customerId: string,
    @Param('orderNumber', { schema: orderNumber }) number: string,
    @Body({ schema: z.object({ reason: z.string().trim().min(1).max(500), conversationId: uuid.nullable().default(null) }) })
    body: { reason: string; conversationId: string | null },
  ) {
    const store = await this.store(storeId);
    const { order } = await this.orders.getForCustomer(store, await this.customer(store, customerId), number);
    const updated = await this.orders.cancel(store, order, { reason: body.reason, by: 'ai', conversationId: body.conversationId });
    return shopperOrderView(updated);
  }

  @Post('handoffs')
  @HttpCode(200)
  async handoff(
    @Param('storeId') storeId: string,
    @Body({
      schema: z.object({
        conversationId: uuid,
        customerId: uuid,
        reason: z.string().trim().min(1).max(500),
        priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
        requestedBy: z.enum(['assistant', 'customer', 'rule']).default('assistant'),
        summary: summarySchema,
      }),
    })
    body: Parameters<ConversationsService['receiveHandoff']>[1],
  ) {
    return this.conversations.receiveHandoff(await this.store(storeId), body);
  }
}
