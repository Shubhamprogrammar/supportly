# AI customer support platform

```
.
├── frontend/     Next.js (TypeScript, Tailwind): dashboard, agent inbox, chat widget
├── backend/      Node.js API (NestJS, TypeScript): auth, stores, orders, tickets
├── ai-service/   Python AI service (FastAPI, Postgres + pgvector, Redis)
└── docker-compose.yml   runs the AI service and its databases
```

Each app has its own dependencies. The Node apps use npm, with a `package.json` in their own folder.

## Run locally

```bash
# AI service (Python) on http://127.0.0.1:8000
cp ai-service/.env.example ai-service/.env   # first time: add your OpenAI key etc.
docker compose up -d --build

# Backend (Node) on http://127.0.0.1:4000
cd backend && npm install && npm run start:dev

# Frontend (Next.js) on http://127.0.0.1:3000
cd frontend && npm install && npm run dev
```

| URL | What |
|---|---|
| http://127.0.0.1:3000 | Frontend |
| http://127.0.0.1:4000 | Backend API |
| http://127.0.0.1:8000/docs | AI service API docs (development only) |

## Production (AI service)

```bash
docker compose -f docker-compose.yml -f ai-service/docker-compose.prod.yml up -d --build
```

See [ai-service/docs/deployment.md](ai-service/docs/deployment.md) for its settings.
