import type { Customer, Order, Product, ReturnRequest } from '../db/schema.js';

export const toMajor = (minor: number) => Math.round(minor) / 100;
export const toMinor = (major: number) => Math.round(major * 100);

/** Statuses from which an order can still be cancelled (before it ships). */
export const CANCELLABLE = new Set(['pending', 'confirmed']);

export function productView(p: Product) {
  return {
    id: p.id,
    sku: p.sku,
    title: p.title,
    description: p.description,
    category: p.category,
    price: toMajor(p.priceMinor),
    stock: p.stock,
    inStock: p.stock > 0,
    url: p.url,
    imageUrl: p.imageUrl,
    active: p.active,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

/** What the AI and the widget get: no internal ids, the address cut down to city and pincode. */
export function shopperOrderView(o: Order, returns: ReturnRequest[] = []) {
  return {
    orderNumber: o.orderNumber,
    status: o.status,
    placedAt: o.placedAt,
    total: toMajor(o.totalMinor),
    currency: o.currency,
    paymentStatus: o.paymentStatus,
    items: o.items.map((i) => ({ sku: i.sku, title: i.title, quantity: i.quantity, price: toMajor(i.priceMinor) })),
    fulfillment: {
      carrier: o.carrier,
      trackingNumber: o.trackingNumber,
      trackingUrl: o.trackingUrl,
      shippedAt: o.shippedAt,
      deliveredAt: o.deliveredAt,
    },
    shippingAddress: o.shippingAddress
      ? { city: o.shippingAddress.city, pincode: o.shippingAddress.pincode }
      : null,
    canCancel: CANCELLABLE.has(o.status),
    returns: returns.map((r) => ({ returnNumber: r.returnNumber, status: r.status, createdAt: r.createdAt })),
  };
}

/** The dashboard's view: everything. */
export function orderView(o: Order, returns: ReturnRequest[] = []) {
  return {
    ...shopperOrderView(o, returns),
    id: o.id,
    customerId: o.customerId,
    customerEmail: o.customerEmail,
    shippingAddress: o.shippingAddress,
    cancelledAt: o.cancelledAt,
    createdAt: o.createdAt,
  };
}

export function returnView(r: ReturnRequest, orderNumber?: string) {
  return {
    id: r.id,
    returnNumber: r.returnNumber,
    orderId: r.orderId,
    orderNumber,
    itemSkus: r.itemSkus,
    reason: r.reason,
    status: r.status,
    createdBy: r.createdBy,
    conversationId: r.conversationId,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

export function customerView(c: Customer) {
  return {
    id: c.id,
    email: c.email,
    name: c.name,
    phone: c.phone,
    verified: c.emailVerifiedAt !== null,
    emailVerifiedAt: c.emailVerifiedAt,
    lastSeenAt: c.lastSeenAt,
    createdAt: c.createdAt,
  };
}
