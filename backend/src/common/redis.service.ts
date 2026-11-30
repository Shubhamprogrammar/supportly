import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { config } from '../config.js';

/** One Redis connection for the app (OTP codes, rate limits, Socket.IO fan-out). */
@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  readonly client = new Redis(config().REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: false });

  constructor() {
    this.client.on('error', (error) => this.logger.warn(`Redis error: ${error.message}`));
  }

  /** Fixed-window counter: true while under `limit` per `windowSeconds`. Fails open if Redis is down. */
  async allow(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    try {
      const count = await this.client.incr(`rl:${key}`);
      if (count === 1) await this.client.expire(`rl:${key}`, windowSeconds);
      return count <= limit;
    } catch {
      return true;
    }
  }

  async onModuleDestroy() {
    await this.client.quit().catch(() => undefined);
  }
}
