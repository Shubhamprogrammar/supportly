import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthenticationModule } from '@nestjs/authentication';
import { DrizzleModule } from '@nestjs/drizzle';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { join } from 'node:path';
import { AiModule } from './ai/ai.module.js';
import { AnalyticsModule } from './analytics/analytics.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { BillingModule } from './billing/billing.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import { CommonModule } from './common/common.module.js';
import { config } from './config.js';
import { ConversationsModule } from './conversations/conversations.module.js';
import { HealthController } from './health.controller.js';
import { ShopifyModule } from './integrations/shopify.module.js';
import { InternalModule } from './internal/internal.module.js';
import { KnowledgeModule } from './knowledge/knowledge.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';
import { StoresModule } from './stores/stores.module.js';
import { WidgetModule } from './widget/widget.module.js';

@Module({
  imports: [
    DrizzleModule.forRootAsync({
      useFactory: async () => {
        const db = drizzle({ connection: { connectionString: config().DATABASE_URL, max: 10 } });
        // The schema is current before the first request. With several instances,
        // run `npm run db:migrate` as a release step instead (MIGRATE_ON_START=false).
        if (process.env.MIGRATE_ON_START !== 'false') {
          await migrate(db, { migrationsFolder: join(import.meta.dirname, '..', 'drizzle') });
        }
        return { db };
      },
    }),
    // Sign-in comes first: its global guard runs before the others.
    AuthenticationModule.forRoot({
      refreshToken: false,
      session: {
        absoluteTtl: '30d',
        idleTtl: '7d',
        trustedOrigins: [config().WEB_ORIGIN],
        cookie: { secure: config().NODE_ENV === 'production' },
      },
    }),
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 300 }]),
    CommonModule,
    AiModule,
    RealtimeModule,
    AuthModule,
    CatalogModule,
    StoresModule,
    ConversationsModule,
    InternalModule,
    WidgetModule,
    KnowledgeModule,
    AnalyticsModule,
    BillingModule,
    ShopifyModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
