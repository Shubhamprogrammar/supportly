import { createAiClient } from './ai/ai-client.service.js';
import { createAnalyticsService } from './analytics/analytics.service.js';
import { createPasswordHasher, type PasswordHasher } from './auth/password.js';
import { createSessionService } from './auth/sessions.js';
import { createUsersRepository } from './auth/users.repository.js';
import { createBillingService } from './billing/billing.service.js';
import { createCatalogService } from './catalog/catalog.service.js';
import { createDemoDataService } from './catalog/demo-data.service.js';
import { createOrderLookupService } from './catalog/order-lookup.service.js';
import { createOrdersService } from './catalog/orders.service.js';
import { createAuditService } from './common/audit.service.js';
import { createMailService } from './common/mail.service.js';
import { createRedisService, type RedisService } from './common/redis.service.js';
import { config } from './config.js';
import { createCannedRepliesService } from './conversations/canned-replies.service.js';
import { createConversationsService } from './conversations/conversations.service.js';
import { createInboxService } from './conversations/inbox.service.js';
import { createTicketsService } from './conversations/tickets.service.js';
import type { Database } from './db/database.js';
import { createShopifyService } from './integrations/shopify.service.js';
import { createLiveLookupService } from './live-lookup/live-lookup.service.js';
import { createInboxGateway, createWidgetGateway } from './realtime/realtime.gateway.js';
import { createTokensService } from './realtime/tokens.service.js';
import { createStoreRole } from './stores/store-access.js';
import { createStoreApiService } from './store-api/store-api.service.js';
import { createStoresService } from './stores/stores.service.js';
import { createVoiceProxy } from './widget/voice.proxy.js';
import { createWidgetService } from './widget/widget.service.js';

/**
 * The composition root: every long-lived service, created once by its factory, in dependency order.
 * Routers receive the parts they need (`Pick<AppContext, 'db' | 'orders'>`); tests can
 * build a context with fakes instead.
 */
export function createContext(db: Database, overrides: { redis?: RedisService; hasher?: PasswordHasher } = {}) {
  const settings = config();

  const redis = overrides.redis ?? createRedisService(settings.REDIS_URL);
  const mail = createMailService();
  const audit = createAuditService(db);
  const ai = createAiClient();
  const tokens = createTokensService();
  const inbox = createInboxGateway(tokens);
  const widgetGateway = createWidgetGateway(tokens);

  const users = createUsersRepository(db);
  const hasher = overrides.hasher ?? createPasswordHasher();
  const sessions = createSessionService(db, {
    secure: settings.NODE_ENV === 'production',
    trustedOrigins: [settings.WEB_ORIGIN],
  });
  const storeRole = createStoreRole(db);

  const catalog = createCatalogService(db);
  const orders = createOrdersService(db, audit);
  const liveLookup = createLiveLookupService(db, audit);
  const orderLookup = createOrderLookupService(db, orders, liveLookup, audit);
  const demo = createDemoDataService(db, catalog, ai);
  const stores = createStoresService(db, ai, audit, mail, users, demo);

  const tickets = createTicketsService(db, inbox);
  const conversations = createConversationsService(db, ai, tickets, inbox, widgetGateway, audit);
  const inboxService = createInboxService(db, conversations, tickets, ai);
  const cannedReplies = createCannedRepliesService(db);

  const analytics = createAnalyticsService(db, conversations);
  const billing = createBillingService(db, conversations, audit);
  const shopify = createShopifyService(db, catalog, stores);
  const storeApi = createStoreApiService(db, catalog, orders, audit);

  const widget = createWidgetService(db, tokens, redis, mail, audit, ai, conversations, widgetGateway, orderLookup);
  widget.registerSocketOwnership();
  const voice = createVoiceProxy(widget, conversations, ai, inbox);

  return {
    db,
    redis,
    mail,
    audit,
    ai,
    tokens,
    inbox,
    widgetGateway,
    users,
    hasher,
    sessions,
    storeRole,
    catalog,
    orders,
    liveLookup,
    orderLookup,
    demo,
    stores,
    tickets,
    conversations,
    inboxService,
    cannedReplies,
    analytics,
    billing,
    shopify,
    storeApi,
    widget,
    voice,
  };
}

export type AppContext = ReturnType<typeof createContext>;
