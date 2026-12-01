import { sql } from 'drizzle-orm';
import { Router } from 'express';
import type { AiClient } from './ai/ai-client.service.js';
import type { RedisService } from './common/redis.service.js';
import type { Database } from './db/database.js';
import { handle } from './http/route.js';

/** /health (liveness) and /health/ready (the database answers; Redis and the AI are reported). */
export function healthRouter(deps: { db: Database; redis: RedisService; ai: AiClient }): Router {
  const router = Router();

  router.get('/', handle(() => ({ status: 'ok' })));

  router.get(
    '/ready',
    handle(async (_req, res) => {
      const checks = {
        database: await deps.db.execute(sql`select 1`).then(() => true, () => false),
        redis: await deps.redis.client.ping().then(() => true, () => false),
        ai: await deps.ai.health(),
      };
      if (!checks.database) {
        res.status(503).json({ status: 'unavailable', checks });
        return;
      }
      return { status: 'ready', checks };
    }),
  );

  return router;
}

