# Demo storefront

A shoe store's own website: catalogue, cart, checkout, orders and a shopper account. It plays
the part of a merchant's site and shows how a store integrates Supportly:

- **Store API** (server-side, secret key): products, categories and order placement
  ([docs/store-api.md](../docs/store-api.md)). Every order lands in Supportly at once, so the AI
  can answer about it.
- **Chat widget**: the loader script on every page. For a signed-in shopper the server signs
  their email (`HMAC-SHA256(identitySecret, email)`), so the widget treats them as verified.
  After sign-out it renders `window.SupportWidget = { reset }` so the chat forgets them.

- **Live order lookup** (optional, [docs/live-lookup.md](../docs/live-lookup.md)): the
  signed endpoints under `src/app/api/supportly/` that Supportly calls when a shopper asks about
  an order, for stores that don't copy orders into Supportly. Set `SUPPORTLY_LOOKUP_SECRET`
  from Integrations → Live order lookup, with the base URL `http://localhost:3001/api/supportly`.
  (This demo has no database, so they read from the Store API; a real store reads its own.)

Shoppers have no passwords: placing an order signs you in (a signed cookie), and you can sign
in again with your email and one of your order numbers.

```bash
cp .env.example .env.local   # fill in the Store API key, identity secret and a session secret
npm install
npm run dev                  # http://localhost:3001
npm run lint && npm run typecheck && npm run build
```

`src/lib/store-api.ts` is the API client, `src/lib/session.ts` the shopper session,
`src/app/layout.tsx` the widget integration, and the form handlers are the `route.ts` files
under `src/app/account` and `src/app/checkout`.
