import { Redis } from 'ioredis';
import { createLogger } from '../http/logger.js';

/** One Redis connection for the app (OTP codes, rate limits). */
export function createRedisService(url: string) {
  const logger = createLogger('Redis');
  const client = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: false });
  client.on('error', (error) => logger.warn(`Redis error: ${error.message}`));

  /** Fixed-window counter: true while under `limit` per `windowSeconds`. Fails open if Redis is down. */
  async function allow(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    try {
      const count = await client.incr(`rl:${key}`);
      if (count === 1) await client.expire(`rl:${key}`, windowSeconds);
      return count <= limit;
    } catch {
      return true;
    }
  }

  async function close(): Promise<void> {
    await client.quit().catch(() => undefined);
  }

  return { client, allow, close };
}

export type RedisService = ReturnType<typeof createRedisService>;
