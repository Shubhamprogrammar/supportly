# AGENTS.md

Supportly's backend: **Express 5 + TypeScript** (ESM), PostgreSQL through **Drizzle ORM**, Redis, Socket.IO.

## Layout

- `src/server.ts`: entry point. Loads `.env`, runs migrations (unless `MIGRATE_ON_START=false`), builds the context, starts HTTP, Socket.IO and the voice WebSocket proxy, shuts down gracefully.
- `src/context.ts`: the composition root. Every service is created once here by its factory, in dependency order. There is no DI container: a new service takes its dependencies as factory parameters and gets added here.
- `src/app.ts`: the Express app. Middleware order and where each router is mounted (machine routes → rate limit → session → public → signed-in).
- `src/http/`: shared HTTP pieces: `handle()` (route wrapper: return the body; POST defaults to 201), `body()/param()/query()` (Zod validation → 400), error classes and the error handler (`{ error: { code, message, details? } }`), `currentUser/currentStore/currentRole`, `limit()`, `createLogger()`.
- `src/<feature>/`: `*.routes.ts` (an Express router factory taking `Pick<AppContext, ...>`), `*.service.ts` (business logic), `*.schemas.ts` (Zod).
- `src/db/schema.ts`: the Drizzle schema. `npm run db:generate` writes a migration into `drizzle/`.

## Conventions

- **Functions, not classes:** a service is a factory, `export function createCatalogService(db: Database) { ...; return { listProducts, ... }; }`, plus `export type CatalogService = ReturnType<typeof createCatalogService>`. Helpers it doesn't return are private. No `this`. The only classes are the error types in `src/http/errors.ts` (the error handler needs `instanceof`).

- **Layers:** a route validates input, calls a service and shapes the response (view functions such as `storeView`, `conversationView`). It never queries the database; services do. Services never import Express or read the request. The one exception is the readiness probe's `select 1` in `health.routes.ts`.

- Relative imports end in `.js`; use `import.meta.dirname`, not `__dirname`.
- Store routes: `Router({ mergeParams: true })` mounted under `/stores/:storeId`, each route declaring its least role: `router.get('/x', storeRole('agent'), handle(...))`. A store the caller isn't a member of is a 404.
- Throw `NotFoundError`, `BadRequestError`, `AppException(status, code, message)` etc. from services and routes; never send error JSON by hand.
- Dashboard auth is a Postgres-backed session cookie (`src/auth/sessions.ts`). The cookie is ignored on cross-site writes (CSRF).
- The AI service is reached only through `src/ai/ai-client.service.ts`. Its calls back to us go to `/internal/...` with `X-Internal-Key`.

## Checks

`npm run typecheck`, `npm run lint`, `npm test` (Vitest; `test/api.spec.ts` needs the `support_test` database and Redis from `docker compose up -d backend-db redis`), `npm run build`.

When a task says how to test, follow it. Otherwise cover the behaviour you change with focused tests.
