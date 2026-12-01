import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { currentStore, currentUser } from '../http/request.js';
import { body, handle, param, parse, query } from '../http/route.js';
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

const returnStatus = z.enum(['requested', 'approved', 'rejected', 'received', 'refunded']);
const ordersQuery = z.object({ q: z.string().max(100).optional(), status: orderStatus.optional(), email: z.string().max(320).optional() });
const cancelSchema = z.object({ reason: z.string().trim().min(1).max(500) });
const returnSchema = z.object({ reason: z.string().trim().min(1).max(500), itemSkus: z.array(z.string().max(64)).max(50).nullable().default(null) });

/** /stores/:storeId: products, orders, returns and customers. */
export function catalogRouter(deps: Pick<AppContext, 'catalog' | 'orders' | 'ai' | 'storeRole'>): Router {
  const { catalog, orders, ai, storeRole } = deps;
  const router = Router({ mergeParams: true });

  // --- products ---

  router.get(
    '/products',
    storeRole('agent'),
    handle(async (req) => (await catalog.listProducts(currentStore(req), query(req, 'q', z.string().max(100).optional()))).map(productView)),
  );

  router.post(
    '/products/import',
    storeRole('admin'),
    handle((req) => catalog.importProductsCsv(currentStore(req), body(req, csvSchema).csv), 200),
  );

  router.post(
    '/products',
    storeRole('admin'),
    handle(async (req) => productView(await catalog.createProduct(currentStore(req), body(req, productSchema)))),
  );

  router.patch(
    '/products/:id',
    storeRole('admin'),
    handle(async (req) =>
      productView(await catalog.updateProduct(currentStore(req), param(req, 'id', uuid), body(req, productSchema.partial()))),
    ),
  );

  router.delete(
    '/products/:id',
    storeRole('admin'),
    handle((req) => catalog.deleteProduct(currentStore(req), param(req, 'id', uuid)), 204),
  );

  // --- orders ---

  router.get(
    '/orders',
    storeRole('agent'),
    handle(async (req) => {
      const rows = await catalog.listOrders(currentStore(req), parse(ordersQuery, req.query));
      const returns = await catalog.returnsForOrders(rows.map((o) => o.id));
      return rows.map((o) => orderView(o, returns.filter((r) => r.orderId === o.id)));
    }),
  );

  router.post(
    '/orders/import',
    storeRole('admin'),
    handle((req) => catalog.importOrdersCsv(currentStore(req), body(req, csvSchema).csv), 200),
  );

  router.post(
    '/orders',
    storeRole('admin'),
    handle(async (req) => orderView(await catalog.createOrder(currentStore(req), body(req, createOrderSchema)))),
  );

  router.get(
    '/orders/:id',
    storeRole('agent'),
    handle(async (req) => {
      const order = await catalog.getOrder(currentStore(req), param(req, 'id', uuid));
      return orderView(order, await catalog.returnsForOrders([order.id]));
    }),
  );

  router.patch(
    '/orders/:id',
    storeRole('agent'),
    handle(async (req) =>
      orderView(await catalog.updateOrder(currentStore(req), param(req, 'id', uuid), body(req, updateOrderSchema))),
    ),
  );

  router.post(
    '/orders/:id/cancel',
    storeRole('agent'),
    handle(async (req) => {
      const store = currentStore(req);
      const id = param(req, 'id', uuid);
      const input = body(req, cancelSchema);
      const order = await catalog.getOrder(store, id);
      return orderView(await orders.cancel(store, order, { reason: input.reason, by: 'agent', actorId: currentUser(req).id }));
    }, 200),
  );

  router.post(
    '/orders/:id/returns',
    storeRole('agent'),
    handle(async (req) => {
      const store = currentStore(req);
      const id = param(req, 'id', uuid);
      const input = body(req, returnSchema);
      const order = await catalog.getOrder(store, id);
      const existing = await catalog.returnsForOrders([order.id]);
      const created = await orders.createReturn(store, order, existing, {
        ...input,
        conversationId: null,
        createdBy: 'agent',
        actorId: currentUser(req).id,
      });
      return returnView(created, order.orderNumber);
    }),
  );

  // --- returns ---

  router.get(
    '/returns',
    storeRole('agent'),
    handle(async (req) => {
      const status = query(req, 'status', returnStatus.optional());
      return (await catalog.listReturns(currentStore(req), status)).map((r) => ({
        ...returnView(r.ret, r.orderNumber),
        customerEmail: r.customerEmail,
      }));
    }),
  );

  router.patch(
    '/returns/:id',
    storeRole('agent'),
    handle(async (req) =>
      returnView(await catalog.updateReturn(currentStore(req), param(req, 'id', uuid), body(req, z.object({ status: returnStatus })).status)),
    ),
  );

  // --- customers ---

  router.get(
    '/customers',
    storeRole('agent'),
    handle(async (req) => (await catalog.listCustomers(currentStore(req), query(req, 'q', z.string().max(100).optional()))).map(customerView)),
  );

  /** A customer with their orders and what the AI remembers about them. */
  router.get(
    '/customers/:id',
    storeRole('agent'),
    handle(async (req) => {
      const store = currentStore(req);
      const customer = await catalog.getCustomer(store, param(req, 'id', uuid));
      const orderRows = customer.email ? await catalog.listOrders(store, { email: customer.email }) : [];
      const memories = await ai
        .memories({ storeId: store.id, customerId: customer.id, verified: customer.emailVerifiedAt !== null })
        .catch(() => null);
      const returns = await catalog.returnsForOrders(orderRows.map((o) => o.id));
      return {
        customer: customerView(customer),
        orders: orderRows.map((o) => orderView(o, returns.filter((r) => r.orderId === o.id))),
        memories,
      };
    }),
  );

  router.delete(
    '/customers/:id/memories/:memoryId',
    storeRole('agent'),
    handle(async (req) => {
      const store = currentStore(req);
      const id = param(req, 'id', uuid);
      const memoryId = param(req, 'memoryId', uuid);
      const customer = await catalog.getCustomer(store, id);
      await ai.deleteMemory({ storeId: store.id, customerId: customer.id, verified: false }, memoryId);
    }, 204),
  );

  return router;
}
