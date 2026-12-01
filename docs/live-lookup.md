# Live order lookup

For stores that keep orders in their own system and don't copy them into Supportly. When a
shopper asks about an order, Supportly asks the store's system at that moment and keeps nothing.

Turn it on in the dashboard: **Integrations → Live order lookup**. Enter the base URL of your
orders API and save. Supportly shows a **signing secret** once: keep it on your server to check
that requests really come from Supportly. While live lookup is on, the assistant, the widget's
order verification and the AI's returns and cancellations use your system instead of the orders
stored in Supportly (the dashboard's Orders page still shows the stored ones).

`storefront/` implements this API (`storefront/src/app/api/supportly/`) as a working example.

## What Supportly sends

Requests go to your base URL plus the paths below, for example
`https://shop.example.com/api/supportly/orders?email=asha%40example.com`.

Every request is for **one verified shopper**: Supportly only calls you after the shopper has
proved their email (signed identity or a one-time code), and always passes that email. Answer
only with orders placed with it; for any other order, answer `404`.

### Signature

```
Supportly-Timestamp: 1796040000
Supportly-Signature: v1=5f2b...   (hex)
```

`v1 = HMAC-SHA256(secret, "<timestamp>.<METHOD>.<path with query>.<body>")`, where `<path with
query>` is exactly the request target (`/api/supportly/orders?email=asha%40example.com`) and
`<body>` is the raw body (empty for GET). Reject the request if the signature doesn't match
(compare in constant time) or the timestamp is more than 5 minutes away from now.

### Endpoints

| Method and path | Body | Answer |
|---|---|---|
| `GET /orders?email=&limit=` | | `{ "items": Order[] }`, newest first, at most `limit` (1–20) |
| `GET /orders/{orderNumber}?email=` | | `Order`, or `404` |
| `POST /orders/{orderNumber}/cancel` | `{ "email", "reason" }` | the updated `Order`; `409` if it can't be cancelled |
| `POST /orders/{orderNumber}/returns` | `{ "email", "reason", "itemSkus": string[] \| null }` | `{ "returnNumber", "status" }`; `409` if refused |

For `409` and other errors, a body of `{ "error": { "message": "..." } }` is shown to the
shopper as the reason. Supportly checks the store's own rules first (actions the AI may take,
the return window, delivered or not), so you only get requests that pass them; you can still
refuse.

### `Order`

The same shape as the [Store API](store-api.md)'s `Order`; extra fields are ignored:

```ts
{
  orderNumber: string;
  status: 'pending' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled' | 'returned';
  placedAt: string;                       // ISO date
  total: number; currency: string;
  paymentStatus?: string;
  items: { sku: string; title: string; quantity: number; price: number }[];
  fulfillment?: { carrier?, trackingNumber?, trackingUrl?, shippedAt?, deliveredAt? };   // nullable
  shippingAddress?: { city: string; pincode: string } | null;
  returns?: { returnNumber: string; status: string; createdAt?: string }[];
}
```

## Limits

- Timeout: 5 seconds per request; answers over 1 MB are refused. If your system is down or
  answers something invalid, the assistant tells the shopper it can't reach order details right
  now (and can hand over to your team).
- No redirects are followed. In production, only public `https://` addresses are called
  (private, loopback and link-local addresses are refused).
