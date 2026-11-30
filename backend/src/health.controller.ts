import { Controller, Get, HttpException } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { SkipThrottle } from '@nestjs/throttler';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import { AiClient } from './ai/ai-client.service.js';
import { RedisService } from './common/redis.service.js';
import type { Database } from './db/database.js';

@Public()
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly redis: RedisService,
    private readonly ai: AiClient,
  ) {}

  /** Liveness: the process is up. */
  @Get()
  live() {
    return { status: 'ok' };
  }

  /** Readiness: the database answers. Redis and the AI service are reported, not required. */
  @Get('ready')
  async ready() {
    const checks = {
      database: await this.db.execute(sql`select 1`).then(() => true, () => false),
      redis: await this.redis.client.ping().then(() => true, () => false),
      ai: await this.ai.health(),
    };
    if (!checks.database) throw new HttpException({ status: 'unavailable', checks }, 503);
    return { status: 'ready', checks };
  }
}
