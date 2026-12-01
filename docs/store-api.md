# Store API (custom websites)

For a store with its own website (not Shopify). The store's **server** uses it to read the
catalogue and place orders, so Supportly's AI knows about every order the moment it's placed.
The `storefront/` app in this repository is a complete example.

## Authentication

Create a key in the dashboard: **Integrations → Custom website → Create API key**. It's shown
once (`sk_...`). Keep it on your server only, never in browser code.

```
Authorization: Bearer sk_...
```

A missing, wrong or revoked key gets `401`. Each key belongs to one store; creating a new one
revokes the old one.

Base URL: `{BACKEND}/v1/store-api` (e.g. `http://localhost:4000/v1/store-api`).
Errors have the usual body: `{ "error": { "code", "message", "details"? } }`.

## Types

```ts
Product = {
  sku: string; title: string; description: string; category: string | null;
  price: number;            // major units (₹1,999.00 → 1999)
  currency: string;         // the store's, e.g. "INR"
  stock: number; inStock: boolean;
  imageUrl: string | null; url: string | null;
}

Order = {
  orderNumber: string;
  status: 'pending' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled' | 'returned';
  paymentStatus: 'paid' | 'pending' | 'cod' | 'refunded';
  placedAt: string;         // ISO date
  total: number; currency: string;
  items: { sku: string; title: string; quantity: number; price: number }[];
  fulfillment: { carrier, trackingNumber, trackingUrl, shippedAt, deliveredAt };   // nullable fields
  shippingAddress: { city: string; pincode: string } | null;
  canCancel: boolean;
  returns: { returnNumber: string; status: string; createdAt: string }[];
}
```

## Endpoints

| Method and path | Answer |
|---|---|
| `GET /store` | `{ name, currency, supportEmail, returnWindowDays, widgetKey }` |
| `GET /categories` | `{ items: [{ name, count }] }`: active products per category |
| `GET /products?q=&category=&limit=` | `{ items: Product[] }`: active products, `limit` 1–100 (default 48), `q` searches title, SKU and category |
| `GET /products/:sku` | `Product`; `404` if unknown or inactive |
| `POST /orders` | `201 Order` (see below) |
| `GET /orders?email=` | `{ items: Order[] }`: that customer's orders, newest first (up to 50) |
| `GET /orders/:orderNumber?email=` | `Order`; `404` unless the order exists **and** was placed with that email |
| `POST /orders/:orderNumber/cancel` | body `{ email, reason }` → `Order`; `409 cannot_cancel` once it has shipped |
| `POST /orders/:orderNumber/returns` | body `{ email, reason, itemSkus: string[] \| null }` → `201 { returnNumber, status }`; `409 not_eligible` (return window, not delivered, already requested), `422 unknown_items` |

### `POST /orders`

```json
{
  "customer": { "email": "asha@example.com", "name": "Asha Rao", "phone": "9800000000" },
  "items": [{ "sku": "TRAIL-X-9", "quantity": 1 }],
  "shippingAddress": { "name": "Asha Rao", "line1": "12 MG Road", "city": "Bengaluru", "state": "Karnataka", "pincode": "560001", "country": "IN" },
  "paymentMethod": "cod"
}
```

- `items`: 1–20 lines, quantity 1–10 each. Prices and titles come from the catalogue, never from
  the request.
- `paymentMethod`: `cod` (cash on delivery → `paymentStatus: "cod"`) or `prepaid` (`"paid"`; the
  store has already taken the payment).
- Stock is reserved atomically: if any line is short, nothing is ordered and the answer is
  `409 out_of_stock` with `details: { sku, available }`. An unknown or inactive SKU is
  `400 unknown_product` with `details: { sku }`.
- The order number is the store's next number (`1041` after `1040`). Status `confirmed`.

## Signed-in shoppers in the chat widget

When your site knows who the shopper is, pass a signed identity before the loader script; the
widget then treats them as verified and the AI can answer about their orders straight away:

```html
<script>window.SupportWidget = { identity: { email, name, hash } }</script>
<script src="{APP}/widget/loader.js" data-key="pk_..." async></script>
```

`hash = HMAC-SHA256(identitySecret, lowercase(email))` in hex, computed on your server
(dashboard → Chat widget → identity secret).

After the shopper signs out, tell the widget to forget their chat session, so the next person
on that computer doesn't see it. Either render `window.SupportWidget = { reset: true }` once, or
(more robust, and what `storefront/` does) render `{ reset: "<id of this sign-out>" }` on every
page until the next sign-in: each new value resets the chat once, and repeating it does nothing.
