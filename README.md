# Supportly: AI customer support for online stores

A multi-store SaaS platform. Each store gets a chat and voice support widget for its website,
plus a dashboard for its team. The AI agent:

- answers questions from the store's own documents (RAG over policies, FAQs, size guides)
- searches the catalogue for products, prices and stock
- looks up a shopper's orders and tracking, once they've verified who they are
- starts returns and cancels unshipped orders, after the shopper confirms
- remembers each shopper's past problems and preferences
- hands the chat to a person, with a summary, when it can't help
- speaks English, Hindi and Hinglish, by text or voice

```
.
├── frontend/     Next.js 16: landing page, dashboard, live inbox, embeddable chat widget
├── backend/      NestJS 12 (Node): auth, stores, catalogue, orders, tickets, widget API, billing
├── ai-service/   FastAPI (Python): AI agent, tools, RAG knowledge base, memory, voice
└── docker-compose.yml
```

See [docs/architecture.md](docs/architecture.md) for how the parts talk to each other.

## Run it locally

Requirements: Docker, Node 24, Python 3.12+ (only if you run the AI service outside Docker),
and an OpenAI API key.

```bash
# 1. Settings (first time). Generate the shared keys once and use them in both files:
#    ai-service/.env  INTERNAL_SERVICE_KEY = backend/.env AI_SERVICE_KEY
#    ai-service/.env  COMMERCE_API_KEY     = backend/.env INTERNAL_API_KEY
cp ai-service/.env.example ai-service/.env     # add OPENAI_API_KEY and the model names
cp backend/.env.example backend/.env           # add the four secrets
cp frontend/.env.example frontend/.env.local

# 2. Databases, Redis and the AI service (http://127.0.0.1:8000)
docker compose up -d --build

# 3. Backend (http://localhost:4000), runs its migrations on start
cd backend && npm install && npm run start:dev

# 4. Frontend (http://localhost:3000)
cd frontend && npm install && npm run dev
```

Open <http://localhost:3000>, create an account and a store **with sample data**. That gives
you 24 products, 40 orders, and three policy documents indexed for the AI. Then:

1. **AI settings → Test your assistant**: you chat as a verified test shopper. Try
   "Where is my order 1012?", "Can I return sale items?", "Trail shoes under 3000?",
   "Mujhe kisi insaan se baat karni hai".
2. **Chat widget → Preview on a demo shop page**: the real widget on a sample storefront,
   as an anonymous shopper. Verify with an order number and email from the Orders page.
   Without SMTP configured, the code is shown in the widget.
3. **Inbox**: chats the AI hands over appear here with a sound. Take over, reply, hand back.

Everything in containers instead (no hot reload):

```bash
DOCKER_COMMERCE_API_URL=http://backend:4000/internal docker compose --profile app up -d --build
```

## Tests

```bash
cd ai-service && .venv/bin/pytest -q          # needs `docker compose up -d db redis`
cd backend && npm test && npm run lint
cd frontend && npm run lint && npm run build
```

CI runs all three: [.github/workflows/ci.yml](.github/workflows/ci.yml).

## What's included

| Area | Where |
|---|---|
| Sign-up, cookie sessions, roles (owner/admin/agent), team invites | `backend/src/auth`, `backend/src/stores` |
| Products, orders, customers, returns, CSV import, demo data | `backend/src/catalog` |
| Shopify sync and webhooks | `backend/src/integrations` |
| Widget API: sessions, OTP / signed identity, streamed replies, confirmations, voice proxy | `backend/src/widget` |
| Internal API the AI's tools call (order privacy enforced here) | `backend/src/internal` |
| Inbox, tickets, canned replies, live updates (Socket.IO) | `backend/src/conversations`, `backend/src/realtime` |
| Analytics, Stripe billing with plan limits | `backend/src/analytics`, `backend/src/billing` |
| Agent, prompts, store tools, confirmations | `ai-service/app/ai`, `ai-service/app/tools` |
| Knowledge base: ingestion, chunking, hybrid search | `ai-service/app/knowledge`, `ai-service/app/services/knowledge.py` |
| Handover summaries and draft replies | `ai-service/app/services/handoff.py` |
| Dashboard pages | `frontend/src/app/stores/[storeId]` |
| Chat widget, loader script, demo shop | `frontend/src/components/widget`, `frontend/public/widget/loader.js`, `frontend/src/app/demo` |

## Production notes

- Set `NODE_ENV=production` in the backend: secure cookies, no development OTP codes, and
  plans that change only through Stripe.
- Configure `SMTP_URL` (OTP codes and invites) and the Stripe keys.
- Put the frontend and backend behind HTTPS. Socket.IO and the voice WebSocket connect
  to the backend directly (`NEXT_PUBLIC_REALTIME_URL`), so forward WebSocket upgrades.
- Keep the AI service private: only the backend should reach it.
- Set each store's **allowed domains** before going live. The widget page then sends
  `frame-ancestors` limited to them.
- AI-service deployment details: [ai-service/docs/deployment.md](ai-service/docs/deployment.md).
