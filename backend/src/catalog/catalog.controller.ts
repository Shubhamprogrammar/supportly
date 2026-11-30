import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { z } from 'zod';
import { AiClient } from '../ai/ai-client.service.js';
import type { StaffUser } from '../auth/auth.types.js';
import type { Store } from '../db/schema.js';
import { CurrentStore, StoreAccessGuard, StoreRole } from '../stores/store-access.guard.js';
import { CatalogService } from './catalog.service.js';
import { OrdersService } from './orders.service.js';
import { customerView, orderView, productView, returnView } from './views.js';

const uuid = z.uuid();
const money = z.number().min(0).max(10_000_000);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

const productSchema = z.object({
  sku: z.string().trim().min(1).max(64),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).optional(),
  category: optionalText(100),
  price: money,
  stock: z.number().int().min(0).max(1_000_000).optional(),
  url: z.url().max(1000).nullable().optional(),
  imageUrl: z.url().max(1000).nullable().optional(),
  active: z.boolean().optional(),
});

const orderStatus = z.enum(['pending', 'confirmed', 'shipped', 'delivered', 'cancelled', 'returned']);
const paymentStatus = z.enum(['paid', 'pending', 'cod', 'refunded']);

const createOrderSchema = z.object({
  orderNumber: z.string().trim().min(1).max(40).regex(/^#?[A-Za-z0-9_-]+$/),
  customerEmail: z.email().max(320),
  customerName: z.string().trim().max(100).optional(),
  status: orderStatus.optional(),
  paymentStatus: paymentStatus.optional(),
  items: z
    .array(z.object({ sku: z.string().trim().min(1).max(64), title: z.string().trim().min(1).max(200), quantity: z.number().int().min(1).max(1000), price: money }))
    .min(1)
    .max(100),
  shippingAddress: z
    .object({ name: z.string().max(100).optional(), line1: z.string().max(200).optional(), city: z.string().trim().min(1).max(100), state: z.string().max(100).optional(), pincode: z.string().trim().max(12), country: z.string().max(60).optional() })
    .nullable()
    .optional(),
  carrier: optionalText(60),
  trackingNumber: optionalText(100),
  trackingUrl: z.url().max(1000).nullable().optional(),
});

const updateOrderSchema = z
  .object({ status: orderStatus, paymentStatus, carrier: optionalText(60), trackingNumber: optionalText(100), trackingUrl: z.url().max(1000).nullable() })
  .partial();

const csvSchema = z.object({ csv: z.string().min(1).max(5_000_000) });

@Controller('stores/:storeId')
@UseGuards(StoreAccessGuard)
export class CatalogController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly orders: OrdersService,
    private readonly ai: AiClient,
  ) {}

  // --- products ---

  @Get('products')
  @StoreRole('agent')
  async products(@CurrentStore() store: Store, @Query('q', { schema: z.string().max(100).optional() }) q?: string) {
    return (await this.catalog.listProducts(store, q)).map(productView);
  }

  @Post('products/import')
  @StoreRole('admin')
  @HttpCode(200)
  importProducts(@CurrentStore() store: Store, @Body({ schema: csvSchema }) body: { csv: string }) {
    return this.catalog.importProductsCsv(store, body.csv);
  }

  @Post('products')
  @StoreRole('admin')
  async createProduct(@CurrentStore() store: Store, @Body({ schema: productSchema }) body: z.infer<typeof productSchema>) {
    return productView(await this.catalog.createProduct(store, body));
  }

  @Patch('products/:id')
  @StoreRole('admin')
  async updateProduct(
    @CurrentStore() store: Store,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: productSchema.partial() }) body: Partial<z.infer<typeof productSchema>>,
  ) {
    return productView(await this.catalog.updateProduct(store, id, body));
  }

  @Delete('products/:id')
  @StoreRole('admin')
  @HttpCode(204)
  deleteProduct(@CurrentStore() store: Store, @Param('id', { schema: uuid }) id: string) {
    return this.catalog.deleteProduct(store, id);
  }

  // --- orders ---

  @Get('orders')
  @StoreRole('agent')
  async listOrders(
    @CurrentStore() store: Store,
    @Query({ schema: z.object({ q: z.string().max(100).optional(), status: orderStatus.optional(), email: z.string().max(320).optional() }) })
    query: { q?: string; status?: z.infer<typeof orderStatus>; email?: string },
  ) {
    const rows = await this.catalog.listOrders(store, query);
    const returns = await this.catalog.returnsForOrders(rows.map((o) => o.id));
    return rows.map((o) => orderView(o, returns.filter((r) => r.orderId === o.id)));
  }

  @Post('orders/import')
  @StoreRole('admin')
  @HttpCode(200)
  importOrders(@CurrentStore() store: Store, @Body({ schema: csvSchema }) body: { csv: string }) {
    return this.catalog.importOrdersCsv(store, body.csv);
  }

  @Post('orders')
  @StoreRole('admin')
  async createOrder(@CurrentStore() store: Store, @Body({ schema: createOrderSchema }) body: z.infer<typeof createOrderSchema>) {
    return orderView(await this.catalog.createOrder(store, body));
  }

  @Get('orders/:id')
  @StoreRole('agent')
  async getOrder(@CurrentStore() store: Store, @Param('id', { schema: uuid }) id: string) {
    const order = await this.catalog.getOrder(store, id);
    return orderView(order, await this.catalog.returnsForOrders([order.id]));
  }

  @Patch('orders/:id')
  @StoreRole('agent')
  async updateOrder(
    @CurrentStore() store: Store,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: updateOrderSchema }) body: z.infer<typeof updateOrderSchema>,
  ) {
    return orderView(await this.catalog.updateOrder(store, id, body));
  }

  @Post('orders/:id/cancel')
  @StoreRole('agent')
  @HttpCode(200)
  async cancelOrder(
    @CurrentStore() store: Store,
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: z.object({ reason: z.string().trim().min(1).max(500) }) }) body: { reason: string },
  ) {
    const order = await this.catalog.getOrder(store, id);
    return orderView(await this.orders.cancel(store, order, { reason: body.reason, by: 'agent', actorId: user.id }));
  }

  @Post('orders/:id/returns')
  @StoreRole('agent')
  async createReturn(
    @CurrentStore() store: Store,
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: z.object({ reason: z.string().trim().min(1).max(500), itemSkus: z.array(z.string().max(64)).max(50).nullable().default(null) }) })
    body: { reason: string; itemSkus: string[] | null },
  ) {
    const order = await this.catalog.getOrder(store, id);
    const existing = await this.catalog.returnsForOrders([order.id]);
    const created = await this.orders.createReturn(store, order, existing, {
      ...body,
      conversationId: null,
      createdBy: 'agent',
      actorId: user.id,
    });
    return returnView(created, order.orderNumber);
  }

  // --- returns ---

  @Get('returns')
  @StoreRole('agent')
  async returns(
    @CurrentStore() store: Store,
    @Query('status', { schema: z.enum(['requested', 'approved', 'rejected', 'received', 'refunded']).optional() }) status?: 'requested',
  ) {
    return (await this.catalog.listReturns(store, status)).map((r) => ({ ...returnView(r.ret, r.orderNumber), customerEmail: r.customerEmail }));
  }

  @Patch('returns/:id')
  @StoreRole('agent')
  async updateReturn(
    @CurrentStore() store: Store,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: z.object({ status: z.enum(['requested', 'approved', 'rejected', 'received', 'refunded']) }) }) body: { status: 'approved' },
  ) {
    return returnView(await this.catalog.updateReturn(store, id, body.status));
  }

  // --- customers ---

  @Get('customers')
  @StoreRole('agent')
  async customers(@CurrentStore() store: Store, @Query('q', { schema: z.string().max(100).optional() }) q?: string) {
    return (await this.catalog.listCustomers(store, q)).map(customerView);
  }

  /** A customer with their orders and what the AI remembers about them. */
  @Get('customers/:id')
  @StoreRole('agent')
  async customer(@CurrentStore() store: Store, @Param('id', { schema: uuid }) id: string) {
    const customer = await this.catalog.getCustomer(store, id);
    const orderRows = customer.email ? await this.catalog.listOrders(store, { email: customer.email }) : [];
    const memories = await this.ai
      .memories({ storeId: store.id, customerId: customer.id, verified: customer.emailVerifiedAt !== null })
      .catch(() => null);
    const returns = await this.catalog.returnsForOrders(orderRows.map((o) => o.id));
    return {
      customer: customerView(customer),
      orders: orderRows.map((o) => orderView(o, returns.filter((r) => r.orderId === o.id))),
      memories,
    };
  }

  @Delete('customers/:id/memories/:memoryId')
  @StoreRole('agent')
  @HttpCode(204)
  async forget(@CurrentStore() store: Store, @Param('id', { schema: uuid }) id: string, @Param('memoryId', { schema: uuid }) memoryId: string) {
    const customer = await this.catalog.getCustomer(store, id);
    await this.ai.deleteMemory({ storeId: store.id, customerId: customer.id, verified: false }, memoryId);
  }
}
