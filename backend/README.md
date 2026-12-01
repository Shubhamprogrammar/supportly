# Supportly backend

Express 5 + TypeScript API: dashboard auth, stores and teams, catalogue and orders, inbox and tickets,
the shopper widget API (with the voice relay), billing, Shopify, and the internal API the AI service
calls. See the [project README](../README.md) for setup and [AGENTS.md](AGENTS.md) for the code layout.

```bash
npm install
npm run dev          # http://localhost:4000, reloads on change (tsx watch)
npm run typecheck
npm run lint
npm test             # needs: docker compose up -d backend-db redis (from the repo root)
npm run build && npm start
```

Database: PostgreSQL 17 (`backend-db` container, port 5433, database `support`), through Drizzle ORM.
Migrations in `drizzle/` run at startup; `npm run db:generate` creates one after a schema change.
