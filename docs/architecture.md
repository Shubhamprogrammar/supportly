# Architecture

```
Store's website ── <script src=".../widget/loader.js" data-key="pk_..."> ──► widget iframe (Next.js /widget/[key])
                                                                                 │
Dashboard (Next.js) ──────── /api/* (rewrite, same origin) ──────────────────────┤ HTTPS + SSE
                     └────── Socket.IO /inbox, /widget, voice WebSocket ─────────┤ (direct to the backend)
                                                                                 ▼
                                                   ┌────────────────────────────────────────┐
                                                   │ backend (Express + TypeScript, :4000)   │
                                                   │ auth, stores, catalogue, orders,        │
                                                   │ tickets, inbox, widget API, billing     │
                                                   └───────┬──────────────────────▲──────────┘
                                         PostgreSQL        │ X-Internal-Key        │ X-Internal-Key
                                         (backend-db)      │ + store/shopper       │ (COMMERCE_API_KEY)
                                         Redis             ▼ headers               │ /internal/*
                                                   ┌────────────────────────────────────────┐
                                                   │ ai-service (FastAPI, :8000, private)    │
                                                   │ agent + tools, RAG, memory, voice       │
                                                   └────────────────────────────────────────┘
                                                     PostgreSQL + pgvector (db), Redis, OpenAI
```

## Who owns which data

| Backend (Node) | AI service (Python) |
|---|---|
| users, sessions, stores, memberships, invites | shoppers (`users`, keyed by store id + backend customer id) |
| customers, products, orders, returns | conversation context and summaries, long-term memories |
| conversations and messages as the inbox shows them | knowledge-base documents and chunks (embeddings + tsvector) |
| tickets, notes, canned replies, audit log | tool-execution audit log, pending confirmations |

A conversation has the same id in both. The backend never reads the AI's tables, and the
reverse is also true.

## Trust boundaries

- **Browsers** only reach the backend, and the dashboard reaches it through the Next.js rewrite.
  - Dashboard users have cookie sessions (`backend/src/auth/sessions.ts`, stored in Postgres).
  - Shoppers have a widget token (30-day JWT) from `POST /v1/widget/session`.
- **Backend → AI service**: `X-Internal-Key`, plus `X-Store-Id`, `X-Customer-Id` and
  `X-Customer-Verified`. Python creates the shopper on first sight. It has no logins and
  isn't reachable from outside.
- **A store's own website → backend**: the Store API (`/v1/store-api`, [docs/store-api.md](store-api.md))
  with a per-store secret key (`Authorization: Bearer sk_...`, stored as a SHA-256 hash), from the
  website's server only. It reads the catalogue and places orders (catalogue prices, stock
  reserved atomically). `storefront/` is an example; its signed-in shoppers reach the widget
  already verified through the signed identity.
- **Backend → a store's own system** (live order lookup, [docs/live-lookup.md](live-lookup.md)):
  optional per store. Order questions are answered from the store's API at that moment instead of
  Supportly's copy. Requests are signed (HMAC, timestamped); in production only public https
  addresses are called (checked on the connected IP), with a 5 s timeout and a 1 MB limit. The
  rules stay in Supportly: verified shopper, their email only, allowed actions, return window.
- **AI service → backend** (the tools): `/internal/stores/:storeId/...` with its own key.
  - **The backend enforces order privacy, not the model.** An order is returned only to a
    verified shopper, and only if it was placed with their verified email. Anyone else gets
    "not found". A prompt-injected model can't widen this.
- **Actions that change something** (`start_return`, `cancel_order`) need the shopper's
  explicit confirmation, in a later message or with the widget's Confirm button
  (`ai-service/app/tools/confirmations.py`). The backend re-checks the store's settings and
  the business rules: the return window, and the order not having shipped.
- **Verification**: either a one-time code sent to the email on an order (rate-limited,
  5 attempts), or the store's site signs the customer's email:
  `HMAC-SHA256(identitySecret, email)`.
- **Embedding**: the widget page sends `frame-ancestors` limited to the store's allowed domains
  (`frontend/src/proxy.ts`).
- **Knowledge-base URLs**: only public `http(s)` addresses are fetched. Private, loopback and
  link-local addresses are refused at every redirect (`ai-service/app/knowledge/fetch.py`).

## A shopper's message, end to end

1. The widget calls `POST /v1/widget/conversations/:id/messages` with the widget token.
   - The backend saves the message.
   - If a person has the chat, it goes to the inbox and the flow stops here.
2. The backend streams `POST /chat/stream` on the AI service, with the shopper headers.
3. Python loads the store's settings (`GET /internal/stores/:id/ai-config`, cached for 60 s),
   the shopper's memories, the recent history, and the tools this store allows. It then runs
   the model.
4. Tool calls go to the knowledge base (local) or to the backend's internal API. Tool results
   can carry a `display` card (an order, products, sources), which the widget shows.
5. The backend relays the reply as Server-Sent Events, saves it with its cards and token
   usage, and updates the inbox over Socket.IO.
6. In the background, Python updates the shopper's memories and the conversation summary.

## Handover

The handover is triggered in one of three ways:
- the model calls `handoff_to_human`
- the shopper presses **Talk to a person**
- the rule "N replies didn't help" fires

Then:

1. Python writes a structured summary (issue, attempted, orders, sentiment, next step,
   language) and calls `POST /internal/stores/:id/handoffs`.
2. The backend opens a ticket (numbered per store), sets the conversation to `waiting_human`,
   posts a system message, and alerts agents.
3. An agent takes over (`human`) and replies. Those messages are kept in the backend. When the
   agent hands back, they're appended to the AI's conversation
   (`POST /conversations/:id/messages` on Python), so the AI knows what was said.

## Voice

The widget opens `ws://<backend>/v1/widget/voice?token=…&conversation=…`. The backend checks
the token and the conversation, then relays frames both ways to Python's
`/api/v1/ws/voice/{id}`, adding the internal headers. It also saves finished turns
(`response.done`) as inbox messages. The protocol is in
[ai-service/docs/websocket-protocol.md](../ai-service/docs/websocket-protocol.md).
