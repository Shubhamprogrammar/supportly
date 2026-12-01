import "server-only";
import { config } from "./config";

/** Typed client for Supportly's Store API (docs/store-api.md). Server-side only: it holds the secret key. */

export interface StoreInfo {
  name: string;
  currency: string;
  supportEmail: string | null;
  returnWindowDays: number;
  widgetKey: string;
}

export interface Product {
  sku: string;
  title: string;
  description: string;
  category: string | null;
  price: number;
  currency: string;
  stock: number;
  inStock: boolean;
  imageUrl: string | null;
  url: string | null;
}

export type OrderStatus = "pending" | "confirmed" | "shipped" | "delivered" | "cancelled" | "returned";

export interface Order {
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: "paid" | "pending" | "cod" | "refunded";
  placedAt: string;
  total: number;
  currency: string;
  items: { sku: string; title: string; quantity: number; price: number }[];
  fulfillment: {
    carrier: string | null;
    trackingNumber: string | null;
    trackingUrl: string | null;
    shippedAt: string | null;
    deliveredAt: string | null;
  };
  shippingAddress: { city: string; pincode: string } | null;
  canCancel: boolean;
  returns: { returnNumber: string; status: string; createdAt: string }[];
}

export interface PlaceOrderInput {
  customer: { email: string; name: string; phone?: string };
  items: { sku: string; quantity: number }[];
  shippingAddress: { name: string; line1: string; city: string; state?: string; pincode: string; country: string };
  paymentMethod: "cod" | "prepaid";
}

/** An error from the Store API, with its machine-readable code (`out_of_stock`, `not_found`...). */
export class StoreApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!config.storeApiKey) {
    throw new StoreApiError(401, "missing_key", "SUPPORTLY_STORE_API_KEY is not set.");
  }
  let response: Response;
  try {
    response = await fetch(`${config.apiUrl}/v1/store-api${path}`, {
      ...init,
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${config.storeApiKey}`,
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new StoreApiError(503, "unreachable", `Supportly is not reachable at ${config.apiUrl}.`);
  }
  const data = (await response.json().catch(() => null)) as
    | (T & { error?: { code?: string; message?: string; details?: Record<string, unknown> } })
    | null;
  if (!response.ok) {
    const error = data?.error;
    throw new StoreApiError(response.status, error?.code ?? "error", error?.message ?? `Request failed (${response.status}).`, error?.details);
  }
  return data as T;
}

const q = (params: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
};

export const storeApi = {
  store: () => call<StoreInfo>("/store"),
  categories: () => call<{ items: { name: string; count: number }[] }>("/categories").then((r) => r.items),
  products: (params: { q?: string; category?: string; limit?: number } = {}) =>
    call<{ items: Product[] }>(`/products${q(params)}`).then((r) => r.items),
  product: (sku: string) => call<Product>(`/products/${encodeURIComponent(sku)}`),
  placeOrder: (input: PlaceOrderInput) => call<Order>("/orders", { method: "POST", body: JSON.stringify(input) }),
  orders: (email: string) => call<{ items: Order[] }>(`/orders${q({ email })}`).then((r) => r.items),
  order: (orderNumber: string, email: string) => call<Order>(`/orders/${encodeURIComponent(orderNumber)}${q({ email })}`),
  cancelOrder: (orderNumber: string, input: { email: string; reason: string }) =>
    call<Order>(`/orders/${encodeURIComponent(orderNumber)}/cancel`, { method: "POST", body: JSON.stringify(input) }),
  startReturn: (orderNumber: string, input: { email: string; reason: string; itemSkus: string[] | null }) =>
    call<{ returnNumber: string; status: string }>(`/orders/${encodeURIComponent(orderNumber)}/returns`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
};

/** Null for a 404, the value otherwise; other errors are rethrown. */
export async function orNull<T>(promise: Promise<T>): Promise<T | null> {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof StoreApiError && error.status === 404) return null;
    throw error;
  }
}
