/**
 * The backend's database: everything about stores and their business.
 *
 * The Python AI service has its own database (conversation context, memories,
 * knowledge-base chunks). The two are linked by ids only: a conversation has the
 * same id in both, and Python knows stores and customers by these tables' ids.
 *
 * Money is stored as integer minor units (paise, cents) to avoid rounding.
 * Every timestamp is `timestamptz` (UTC).
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
const ts = (name: string) => timestamp(name, { withTimezone: true });

// --- people and access ------------------------------------------------------------------

export const users = pgTable('users', {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull().unique(), // always lower-cased
  name: text().notNull(),
  passwordHash: text('password_hash').notNull(),
  isPlatformAdmin: boolean('is_platform_admin').notNull().default(false),
  createdAt: createdAt(),
});

/** Dashboard sign-in sessions (the cookie's SHA-256 is the id; see auth/session.store.ts). */
export const authSessions = pgTable(
  'auth_sessions',
  {
    id: text().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: ts('created_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    lastActiveAt: ts('last_active_at').notNull(),
    mfa: text(),
    metadata: jsonb().$type<Record<string, unknown>>(),
  },
  (t) => [index('auth_sessions_user_idx').on(t.userId), index('auth_sessions_expiry_idx').on(t.expiresAt)],
);

export type Role = 'owner' | 'admin' | 'agent';
export type Plan = 'free' | 'starter' | 'growth';

export interface AiSettings {
  assistantName: string;
  tone: 'friendly' | 'professional' | 'concise';
  greeting: string;
  customInstructions: string;
  bannedTopics: string[];
  allowedActions: Array<'returns' | 'cancellations'>;
  handoffEnabled: boolean;
  memoryEnabled: boolean;
  businessHours: string | null;
  /** Hand over automatically after this many replies the shopper says didn't help. */
  maxFailedReplies: number;
}

export interface WidgetSettings {
  color: string;
  position: 'right' | 'left';
  launcherText: string;
  voiceEnabled: boolean;
}

export const stores = pgTable('stores', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  websiteUrl: text('website_url'),
  supportEmail: text('support_email'),
  currency: text().notNull().default('INR'),
  timezone: text().notNull().default('Asia/Kolkata'),
  // Public: pasted into the store's website. Identifies the store, grants nothing else.
  widgetKey: text('widget_key').notNull().unique(),
  // Pages allowed to embed the widget, e.g. ["shop.example.com"]. Empty: any (dev only).
  allowedDomains: text('allowed_domains').array().notNull().default(sql`'{}'::text[]`),
  // HMAC secret for the store's site to vouch for a signed-in customer (verified identity).
  identitySecret: text('identity_secret').notNull(),
  returnWindowDays: integer('return_window_days').notNull().default(30),
  aiSettings: jsonb('ai_settings').$type<AiSettings>().notNull(),
  widgetSettings: jsonb('widget_settings').$type<WidgetSettings>().notNull(),
  plan: text().$type<Plan>().notNull().default('free'),
  stripeCustomerId: text('stripe_customer_id'),
  stripeSubscriptionId: text('stripe_subscription_id'),
  isDemo: boolean('is_demo').notNull().default(false),
  createdAt: createdAt(),
});

export const memberships = pgTable(
  'memberships',
  {
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text().$type<Role>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.storeId, t.userId] }), index('memberships_user_idx').on(t.userId)],
);

export const invites = pgTable(
  'invites',
  {
    id: uuid().primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    email: text().notNull(),
    role: text().$type<Role>().notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    invitedBy: uuid('invited_by').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: ts('expires_at').notNull(),
    acceptedAt: ts('accepted_at'),
    createdAt: createdAt(),
  },
  (t) => [index('invites_store_idx').on(t.storeId)],
);

// --- the store's business -------------------------------------------------------------

/**
 * A shopper. Widget visitors start anonymous (no email); verifying with an order
 * number + email (OTP), or the store's signed identity, sets `email` and
 * `emailVerifiedAt`. Orders are matched to a verified shopper by email.
 */
export const customers = pgTable(
  'customers',
  {
    id: uuid().primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    email: text(),
    name: text(),
    phone: text(),
    emailVerifiedAt: ts('email_verified_at'),
    externalId: text('external_id'),
    lastSeenAt: ts('last_seen_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('customers_store_email_idx').on(t.storeId, t.email),
    uniqueIndex('customers_store_external_idx').on(t.storeId, t.externalId),
  ],
);

export const products = pgTable(
  'products',
  {
    id: uuid().primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    sku: text().notNull(),
    title: text().notNull(),
    description: text().notNull().default(''),
    category: text(),
    priceMinor: integer('price_minor').notNull(),
    stock: integer().notNull().default(0),
    url: text(),
    imageUrl: text('image_url'),
    active: boolean().notNull().default(true),
    externalId: text('external_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('products_store_sku_idx').on(t.storeId, t.sku),
    index('products_store_idx').on(t.storeId, t.active),
  ],
);

export type OrderStatus = 'pending' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled' | 'returned';
export type PaymentStatus = 'paid' | 'pending' | 'cod' | 'refunded';

export interface OrderItem {
  sku: string;
  title: string;
  quantity: number;
  priceMinor: number;
}

export interface Address {
  name?: string;
  line1?: string;
  city: string;
  state?: string;
  pincode: string;
  country?: string;
}

export const orders = pgTable(
  'orders',
  {
    id: uuid().primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    // Matched against a verified shopper's email: the privacy boundary for order lookups.
    customerEmail: text('customer_email').notNull(),
    orderNumber: text('order_number').notNull(),
    status: text().$type<OrderStatus>().notNull().default('confirmed'),
    paymentStatus: text('payment_status').$type<PaymentStatus>().notNull().default('paid'),
    totalMinor: integer('total_minor').notNull(),
    currency: text().notNull().default('INR'),
    items: jsonb().$type<OrderItem[]>().notNull(),
    shippingAddress: jsonb('shipping_address').$type<Address>(),
    carrier: text(),
    trackingNumber: text('tracking_number'),
    trackingUrl: text('tracking_url'),
    placedAt: ts('placed_at').notNull().defaultNow(),
    shippedAt: ts('shipped_at'),
    deliveredAt: ts('delivered_at'),
    cancelledAt: ts('cancelled_at'),
    externalId: text('external_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('orders_store_number_idx').on(t.storeId, t.orderNumber),
    index('orders_store_email_idx').on(t.storeId, t.customerEmail),
    index('orders_store_placed_idx').on(t.storeId, t.placedAt),
  ],
);

export type ReturnStatus = 'requested' | 'approved' | 'rejected' | 'received' | 'refunded';
export type Actor = 'ai' | 'agent' | 'customer' | 'system';

export const returnRequests = pgTable(
  'return_requests',
  {
    id: uuid().primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    returnNumber: text('return_number').notNull(),
    itemSkus: jsonb('item_skus').$type<string[] | null>(),
    reason: text().notNull(),
    status: text().$type<ReturnStatus>().notNull().default('requested'),
    createdBy: text('created_by').$type<Actor>().notNull(),
    conversationId: uuid('conversation_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('returns_store_number_idx').on(t.storeId, t.returnNumber),
    index('returns_order_idx').on(t.orderId),
  ],
);

// --- support -----------------------------------------------------------------------------

export type ConversationStatus = 'ai' | 'waiting_human' | 'human' | 'closed';

export interface HandoffSummary {
  issue: string;
  attempted: string;
  order_numbers: string[];
  sentiment: string;
  next_step: string;
  language: string;
}

/** Same id as the conversation in the AI service. */
export const conversations = pgTable(
  'conversations',
  {
    id: uuid().primaryKey(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    channel: text().$type<'chat' | 'voice'>().notNull().default('chat'),
    status: text().$type<ConversationStatus>().notNull().default('ai'),
    assignedAgentId: uuid('assigned_agent_id').references(() => users.id, { onDelete: 'set null' }),
    subject: text(),
    aiSummary: jsonb('ai_summary').$type<HandoffSummary>(),
    // Topic label for analytics ("order status", "returns", ...), set by the first reply.
    topic: text(),
    isTest: boolean('is_test').notNull().default(false),
    handedOffAt: ts('handed_off_at'),
    firstAgentReplyAt: ts('first_agent_reply_at'),
    closedAt: ts('closed_at'),
    resolvedBy: text('resolved_by').$type<'ai' | 'agent'>(),
    lastMessageAt: ts('last_message_at').notNull().defaultNow(),
    messageCount: integer('message_count').notNull().default(0),
    failedReplies: integer('failed_replies').notNull().default(0),
    csat: integer(),
    csatComment: text('csat_comment'),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index('conversations_store_status_idx').on(t.storeId, t.status, t.lastMessageAt),
    index('conversations_store_created_idx').on(t.storeId, t.createdAt),
    index('conversations_customer_idx').on(t.customerId, t.lastMessageAt),
  ],
);

export type MessageRole = 'customer' | 'ai' | 'agent' | 'system';

/** One card shown with a message: an order, products, sources, a confirmation... */
export type MessageCard = Record<string, unknown> & { type: string };

export const messages = pgTable(
  'messages',
  {
    id: uuid().primaryKey().defaultRandom(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id').notNull(),
    role: text().$type<MessageRole>().notNull(),
    authorUserId: uuid('author_user_id').references(() => users.id, { onDelete: 'set null' }),
    content: text().notNull(),
    cards: jsonb().$type<MessageCard[]>().notNull().default(sql`'[]'::jsonb`),
    // Not yet copied to the AI service (messages exchanged while an agent had the chat).
    pendingAiSync: boolean('pending_ai_sync').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index('messages_conversation_idx').on(t.conversationId, t.createdAt)],
);

export type TicketStatus = 'open' | 'pending' | 'solved' | 'closed';
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';

export const tickets = pgTable(
  'tickets',
  {
    id: uuid().primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    number: integer().notNull(),
    conversationId: uuid('conversation_id').references(() => conversations.id, { onDelete: 'set null' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    subject: text().notNull(),
    reason: text(),
    priority: text().$type<TicketPriority>().notNull().default('normal'),
    status: text().$type<TicketStatus>().notNull().default('open'),
    assigneeId: uuid('assignee_id').references(() => users.id, { onDelete: 'set null' }),
    tags: text().array().notNull().default(sql`'{}'::text[]`),
    aiSummary: jsonb('ai_summary').$type<HandoffSummary>(),
    requestedBy: text('requested_by').$type<'assistant' | 'customer' | 'rule' | 'agent'>().notNull(),
    solvedAt: ts('solved_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('tickets_store_number_idx').on(t.storeId, t.number),
    index('tickets_store_status_idx').on(t.storeId, t.status, t.createdAt),
  ],
);

export const ticketNotes = pgTable(
  'ticket_notes',
  {
    id: uuid().primaryKey().defaultRandom(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
    body: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('ticket_notes_ticket_idx').on(t.ticketId, t.createdAt)],
);

export const cannedReplies = pgTable(
  'canned_replies',
  {
    id: uuid().primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    title: text().notNull(),
    body: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('canned_replies_store_idx').on(t.storeId)],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid().primaryKey().defaultRandom(),
    storeId: uuid('store_id').references(() => stores.id, { onDelete: 'cascade' }),
    actorType: text('actor_type').$type<Actor | 'user'>().notNull(),
    actorId: text('actor_id'),
    action: text().notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    details: jsonb().$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [index('audit_logs_store_idx').on(t.storeId, t.createdAt)],
);

export type IntegrationKind = 'shopify' | 'store_api' | 'live_lookup';

/** Live order lookup: orders are fetched from the store's own API when a shopper asks (docs/live-lookup.md). */
export interface LiveLookupConfig {
  baseUrl: string;
  enabled: boolean;
  /** AES-256-GCM encrypted signing secret (see common/crypto.ts); shown to the store once. */
  secretEncrypted: string;
}

/** The Store API key of a custom website: only its SHA-256 is kept; the key is shown once. */
export interface StoreApiConfig {
  keyHash: string;
  /** The first characters, to recognise the key in the dashboard (`sk_AbC1…`). */
  keyPrefix: string;
  createdBy: string;
}

export interface ShopifyConfig {
  shopDomain: string;
  /** AES-256-GCM encrypted Admin API access token (see common/crypto.ts). */
  accessTokenEncrypted: string;
  /** Encrypted shared secret for verifying Shopify webhooks. */
  webhookSecretEncrypted: string | null;
}

export const integrations = pgTable(
  'integrations',
  {
    id: uuid().primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    kind: text().$type<IntegrationKind>().notNull(),
    config: jsonb().$type<ShopifyConfig | StoreApiConfig | LiveLookupConfig>().notNull(),
    status: text().$type<'connected' | 'error'>().notNull().default('connected'),
    lastSyncAt: ts('last_sync_at'),
    lastError: text('last_error'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('integrations_store_kind_idx').on(t.storeId, t.kind)],
);

export type User = typeof users.$inferSelect;
export type Store = typeof stores.$inferSelect;
export type Customer = typeof customers.$inferSelect;
export type Product = typeof products.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type ReturnRequest = typeof returnRequests.$inferSelect;
export type Conversation = typeof conversations.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type Ticket = typeof tickets.$inferSelect;
