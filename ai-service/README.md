# AI service: the support agent behind Supportly

The private AI service of the support platform (see the [root README](../README.md) and
[../docs/architecture.md](../docs/architecture.md)). It runs a store's support assistant:
- the model and its tools: store documents, products, orders, returns, cancellations, handover
- RAG over each store's knowledge base
- long-term memory per shopper
- streaming chat and real-time voice, in English, Hindi and Hinglish

FastAPI, PostgreSQL + pgvector, Redis and the OpenAI API.

**Only the Node backend calls this service.** There are no user accounts here. Every request
carries:

| Header | Meaning |
|---|---|
| `X-Internal-Key` | the shared secret (`INTERNAL_SERVICE_KEY`); every route except health needs it |
| `X-Store-Id` | the store (knowledge-base routes need only this) |
| `X-Customer-Id` | the backend's customer id; the first request creates the shopper |
| `X-Customer-Verified` | `true` once the backend has verified the shopper (a hint for the prompt; the backend enforces it) |
| `X-Customer-Name` | optional, URL-encoded |

For store data (settings, products, orders, returns, handovers), the service calls the
backend's internal API at `COMMERCE_API_URL` with `COMMERCE_API_KEY`.

## Requirements

- Python 3.12+ (developed on 3.14; the Docker image uses 3.13)
- Docker with Docker Compose v2

## Quick start

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env        # SECRET_KEY, INTERNAL_SERVICE_KEY, COMMERCE_API_KEY, OPENAI_*
docker compose up -d db redis
alembic upgrade head
uvicorn app.main:app --reload --port 8000
```

Swagger UI is at <http://localhost:8000/docs> (not in production). To call the API by hand,
send the headers above with any HTTP client, for example:

```bash
H=(-H "X-Internal-Key: $INTERNAL_SERVICE_KEY" -H "X-Store-Id: store_1" -H "X-Customer-Id: cust_1")
curl -s "${H[@]}" -H 'content-type: application/json' -d '{"message":"Where is my order?"}' \
  localhost:8000/api/v1/chat
```

Store tools need the backend running (they call its internal API). Without it, replies
still work, and tool calls report that the store's systems can't be reached.

## Main endpoints (prefix `/api/v1`)

| Endpoint | What it does |
|---|---|
| `POST /chat`, `POST /chat/stream` | one turn (JSON or Server-Sent Events: `start`, `delta`, `tool_started`, `tool`, `done`, `error`) |
| `GET/POST/PATCH/DELETE /conversations...` | the shopper's conversations; `POST /conversations/{id}/messages` appends agent-side messages |
| `POST /voice/turn`, `POST /voice/transcribe`, `POST /voice/synthesize` | voice over HTTP |
| `WS /ws/voice/{id\|new}` | real-time voice ([docs/websocket-protocol.md](docs/websocket-protocol.md)); the headers above go on the handshake |
| `GET/POST/DELETE /memories...` | what the assistant remembers about the shopper |
| `GET /tools`, `POST /tools/confirmations/{id}/approve\|reject` | tools, and confirming an action |
| `/knowledge/documents` (`file`, `url`, `text`, `{id}/reindex`), `POST /knowledge/search` | the store's knowledge base |
| `POST /assist/handoff`, `/assist/summary`, `/assist/suggest-reply` | handover to a person, summaries, draft replies for agents |

### Tools the assistant can use

`search_knowledge_base`, `search_products`, `list_my_orders`, `get_order_status`,
`check_return_eligibility`, `start_return` (confirmation), `cancel_order` (confirmation),
`handoff_to_human`, `find_memories`, `delete_memory` (confirmation),
`confirm_pending_action`, and optionally `search_web`. A store can switch returns,
cancellations and handover off; switched-off tools aren't offered to the model.

### Knowledge base (RAG)

1. A document is added as an upload (PDF, Markdown, text, HTML), a public URL (fetched
   safely, private addresses refused) or pasted text.
2. In the background, it's split into heading-aware chunks with overlap and embedded.
3. Search combines vector similarity (pgvector) and Postgres full-text search with
   reciprocal rank fusion. A weak vector match is dropped unless keyword search also
   found it.

Code: `app/knowledge/`, `app/services/knowledge.py`.

## Run everything in Docker

```bash
cp .env.example .env    # set SECRET_KEY, INTERNAL_SERVICE_KEY, COMMERCE_API_KEY first
docker compose up -d --build
curl localhost:8000/api/v1/ready
docker compose logs -f api
```

The `api` container runs `alembic upgrade head` before starting Uvicorn. Inside the Compose
network it talks to the `db` and `redis` services by name, which overrides the host-oriented
`DATABASE_URL` and `REDIS_URL` in `.env`. The `maintenance` container runs the housekeeping
loop (see [Operations](#operations)).

For production, layer `docker-compose.prod.yml` on top of the base file. It sets
`APP_ENV=production`, stops publishing the database, and requires `POSTGRES_PASSWORD` and
`FORWARDED_ALLOW_IPS`. See [docs/deployment.md](docs/deployment.md):

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

### Ports

| Service    | Host address        | Notes                                                      |
|------------|---------------------|------------------------------------------------------------|
| API        | `127.0.0.1:8000`    | Change with `API_PORT`                                     |
| PostgreSQL | `127.0.0.1:5432`    | Change with `POSTGRES_PORT`                                |
| Redis      | `127.0.0.1:6380`    | Not 6379, so it doesn't clash with a host Redis. Change with `REDIS_PORT` |

All ports bind to localhost only.

### Fedora / SELinux

The Postgres init-script mount uses the `:Z` option so SELinux allows the container to read it.
If you use Podman, `podman compose up -d` works with the same file.

## Tests

```bash
pytest                     # everything; integration tests skip if Postgres isn't running
pytest -m "not integration"   # unit + API tests only, no infrastructure needed
pytest -m integration         # real PostgreSQL + Redis (needs `docker compose up -d db redis`)
ruff check . && ruff format --check .
```

- Integration tests use a separate `companion_test` database (created automatically the first
  time the Postgres volume starts) and Redis DB 15. Override them with `TEST_DATABASE_URL` and
  `TEST_REDIS_URL`.
- Each infrastructure-backed test runs inside a transaction that is rolled back, so nothing
  persists between tests. Any test that uses these fixtures is automatically marked
  `integration`.
- No test ever calls OpenAI or any other paid API. The OpenAI provider is tested through the
  real SDK against a mocked HTTP transport.
- Check compatibility with the Docker image's Python version (3.13):
  ```bash
  docker run --rm --network host -v "$PWD":/src:ro,Z -w /src -e PYTHONPYCACHEPREFIX=/tmp/pyc \
    python:3.13-slim sh -c "pip install -q -r requirements-dev.txt && python -m pytest -q -p no:cacheprovider"
  ```

### Manual test with the real OpenAI API

This costs a few cents and needs `OPENAI_API_KEY` and `OPENAI_CHAT_MODEL` set.

```bash
python -m scripts.live_chat_smoke            # 6-turn English/Hinglish/Hindi conversation
python -m scripts.live_chat_smoke --stream   # same, streamed
python -m scripts.live_voice_smoke           # TTS → STT → companion → TTS round trip; saves mp3s
python -m scripts.live_memory_smoke          # against a running server: remember, recall, correct, forget
python -m scripts.live_tools_smoke           # against a running server: reminders, tasks, confirmations
python -m scripts.live_voice_ws_smoke --audio-dir DIR   # real WebSocket: latency, barge-in, tools
```

## Operations

The `maintenance` Compose service runs housekeeping every `MAINTENANCE_INTERVAL_MINUTES`
(default 6 h):

- the conversation retention purge
- deleting expired refresh tokens
- expiring stale confirmations
- deleting `tool_executions` older than `TOOL_EXECUTION_RETENTION_DAYS`

To run it by hand:

```bash
python -m scripts.maintenance            # one pass (also fine from cron)
docker compose run --rm maintenance python -m scripts.maintenance
python -m scripts.purge_conversations    # retention purge only
python -m scripts.load_check --base-url http://127.0.0.1:8000   # non-AI load check (throwaway stack)
```

Backups, monitoring, upgrades and the security checklist are in
[docs/deployment.md](docs/deployment.md).

## Configuration

All settings come from environment variables or `.env`. See [.env.example](.env.example).
`SECRET_KEY` (≥ 32 chars) and `DATABASE_URL` (must use `postgresql+asyncpg://`) are required.
OpenAI model names are intentionally blank in `.env.example`. Set them to models your
account has (`python -m scripts.list_openai_models`). The companion's name is `COMPANION_NAME`
(default `Mira`).

## Migrations

```bash
alembic upgrade head                          # apply
alembic revision --autogenerate -m "message"  # new migration after model changes
alembic downgrade -1                          # roll back one
alembic -x db_url=postgresql+asyncpg://... upgrade head   # target another database
```

## Project layout

```
app/
  main.py            app factory, lifespan, middleware wiring
  core/              config, database, redis, logging, middleware, exceptions
  api/               dependencies, router, routes/ (thin HTTP handlers), websocket/
  ai/                agent, tones, prompts, context, language, OpenAI client
  commerce/          principal and store settings, client for the backend's internal API
  knowledge/         document extraction, chunking, safe page fetching
  audio/             voice engine: validation, STT, TTS, streaming helpers, optional audio storage
  memory/            memory engine: embeddings, retrieval, extraction, summaries
  tools/             tool engine: registry, strict schemas, executor, confirmations, tools
  services/          business logic (conversations, chat, voice, memories, knowledge, handoff, tool actions)
  schemas/           Pydantic request/response models
  models/            SQLAlchemy ORM models (shoppers, profiles, conversations, messages, memories, knowledge base)
  repositories/      data access (PostgreSQL, Redis)
migrations/          Alembic (async)
docker/postgres/     DB init scripts
scripts/             start.sh (container entrypoint), maintenance, purge, model listing, live smoke tests
tests/{unit,api,integration}
docs/                architecture, status, deployment, WebSocket protocol
```

Further documentation:

- [docs/architecture.md](docs/architecture.md): design and conventions
- [docs/status.md](docs/status.md): implementation status per phase
- [docs/websocket-protocol.md](docs/websocket-protocol.md): real-time voice protocol
- [docs/deployment.md](docs/deployment.md): production deployment and operations
