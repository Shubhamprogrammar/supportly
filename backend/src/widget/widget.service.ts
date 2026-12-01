import { and, desc, eq, isNotNull, ne } from 'drizzle-orm';
import { randomInt } from 'node:crypto';
import { AiClient } from '../ai/ai-client.service.js';
import { AuditService } from '../common/audit.service.js';
import { hmacHex, safeEqual, sha256 } from '../common/crypto.js';
import { AppException } from '../http/errors.js';
import { MailService } from '../common/mail.service.js';
import { RedisService } from '../common/redis.service.js';
import { config } from '../config.js';
import { ConversationsService, conversationView } from '../conversations/conversations.service.js';
import type { Database } from '../db/database.js';
import { conversations, type Customer, customers, type Store, stores } from '../db/schema.js';
import type { OrderLookupService } from '../catalog/order-lookup.service.js';
import { WidgetGateway } from '../realtime/realtime.gateway.js';
import { type WidgetClaims, TokensService } from '../realtime/tokens.service.js';
import { NotFoundError } from '../http/errors.js';

const OTP_TTL_SECONDS = 600;
const OTP_MAX_ATTEMPTS = 5;

export interface WidgetContext {
  store: Store;
  customer: Customer;
  claims: WidgetClaims;
}

function maskEmail(email: string | null) {
  if (!email) return null;
  const [user, domain] = email.split('@');
  return `${user.slice(0, 2)}${'*'.repeat(Math.max(1, user.length - 2))}@${domain}`;
}

/** The shopper-facing side: widget sessions, identity verification, ownership checks. */
export function createWidgetService(
  db: Database,
  tokens: TokensService,
  redis: RedisService,
  mail: MailService,
  audit: AuditService,
  ai: AiClient,
  conversationsService: ConversationsService,
  gateway: WidgetGateway,
  orderLookup: OrderLookupService,
) {

  /** Lets the widget socket check that a conversation belongs to its shopper. */
  function registerSocketOwnership() {
    gateway.setOwnershipCheck(async (customerId, conversationId) => {
      const [row] = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(and(eq(conversations.id, conversationId), eq(conversations.customerId, customerId)));
      return Boolean(row);
    });
  }

  async function storeByKey(widgetKey: string): Promise<Store> {
    const [store] = await db.select().from(stores).where(eq(stores.widgetKey, widgetKey));
    if (!store) throw new NotFoundError('Unknown widget key.');
    return store;
  }

  /** Public look and feel, before a session exists (also used for frame-ancestors). */
  function publicConfig(store: Store) {
    return {
      storeName: store.name,
      assistantName: store.aiSettings.assistantName,
      greeting: store.aiSettings.greeting,
      handoffEnabled: store.aiSettings.handoffEnabled,
      widget: store.widgetSettings,
      allowedDomains: store.allowedDomains,
    };
  }

  /** Resolve a widget token (Authorization: Bearer) into store + customer. */
  async function fromToken(token: string | undefined): Promise<WidgetContext> {
    if (!token) throw new AppException(401, 'unauthenticated', 'Missing chat session.');
    const claims = tokens.verifyWidget(token);
    const [row] = await db
      .select({ store: stores, customer: customers })
      .from(customers)
      .innerJoin(stores, eq(stores.id, customers.storeId))
      .where(and(eq(customers.id, claims.customerId), eq(customers.storeId, claims.storeId)));
    if (!row) throw new AppException(401, 'unauthenticated', 'Your chat session has expired. Please reload the page.');
    return { ...row, claims };
  }

  /**
   * Start or resume a widget session. A returning browser keeps its customer (and so
   * the AI's memory of them). The store's site can vouch for a signed-in customer with
   * `identity.hash = HMAC-SHA256(identitySecret, email)`, which verifies them at once.
   */
  async function session(
    widgetKey: string,
    token: string | undefined,
    identity: { email: string; name?: string; hash: string } | undefined,
  ) {
    const store = await storeByKey(widgetKey);
    let customer: Customer | undefined;
    let test = false;
    if (token) {
      try {
        const existing = await fromToken(token);
        if (existing.store.id === store.id) {
          customer = existing.customer;
          test = existing.claims.test ?? false;
        }
      } catch {
        // expired or from another store: start fresh
      }
    }

    if (identity) {
      const email = identity.email.trim().toLowerCase();
      if (!safeEqual(hmacHex(store.identitySecret, email), identity.hash.toLowerCase())) {
        throw new AppException(401, 'invalid_identity', 'The identity signature is invalid.');
      }
      if (customer?.email !== email || !customer?.emailVerifiedAt) {
        const [known] = await db
          .select()
          .from(customers)
          .where(and(eq(customers.storeId, store.id), eq(customers.email, email), isNotNull(customers.emailVerifiedAt)))
          .orderBy(customers.createdAt)
          .limit(1);
        // A guest chat in this browser moves into the account. One that belongs to someone
        // else (verified as another email) is left alone: a shared browser must not hand over
        // their chat history, or rewrite their identity.
        const guest = customer && !customer.emailVerifiedAt ? customer : undefined;
        customer = known ?? (await verifyCustomer(guest ?? (await newCustomer(store)), email, identity.name));
      }
    }

    customer ??= await newCustomer(store);
    await db.update(customers).set({ lastSeenAt: new Date() }).where(eq(customers.id, customer.id));

    const [latest] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.customerId, customer.id), ne(conversations.status, 'closed')))
      .orderBy(desc(conversations.lastMessageAt))
      .limit(1);

    return {
      token: tokens.widget({
        storeId: store.id,
        customerId: customer.id,
        test,
      }),
      customer: customerView(customer),
      store: publicConfig(store),
      conversation: latest
        ? {
            ...conversationView(latest),
            messages: await conversationsService.messages(latest.id),
          }
        : null,
    };
  }

  function customerView(c: Customer) {
    return {
      id: c.id,
      name: c.name,
      verified: c.emailVerifiedAt !== null,
      email: maskEmail(c.email),
    };
  }

  async function newCustomer(store: Store) {
    const [created] = await db.insert(customers).values({ storeId: store.id }).returning();
    return created;
  }

  async function verifyCustomer(customer: Customer, email: string, name?: string | null) {
    const [updated] = await db
      .update(customers)
      .set({ email, emailVerifiedAt: new Date(), name: name ?? customer.name })
      .where(eq(customers.id, customer.id))
      .returning();
    return updated;
  }

  // --- verification by order number + email (one-time code) --------------------------

  async function startVerification(ctx: WidgetContext, orderNumber: string, email: string, ip: string) {
    const normalised = email.trim().toLowerCase();
    const allowed = (await redis.allow(`otp:customer:${ctx.customer.id}`, 5, 3600)) && (await redis.allow(`otp:ip:${ip}`, 20, 3600));
    if (!allowed) throw new AppException(429, 'rate_limited', 'Too many attempts. Please try again later.');
    if (!(await orderLookup.orderBelongsTo(ctx.store, orderNumber, normalised))) {
      throw new AppException(404, 'no_matching_order', "We couldn't find an order with that number and email.");
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await redis.client.set(
      `otp:${ctx.customer.id}`,
      JSON.stringify({
        codeHash: sha256(code),
        email: normalised,
        attempts: 0,
      }),
      'EX',
      OTP_TTL_SECONDS,
    );
    await mail.send(
      normalised,
      `Your ${ctx.store.name} verification code`,
      `Your code is ${code}. It expires in 10 minutes.\n\nIf you didn't ask for it, you can ignore this email.`,
    );
    const devCode = !mail.configured && config().NODE_ENV !== 'production' ? code : undefined;
    return {
      sent: true,
      email: maskEmail(normalised),
      ...(devCode ? { devCode } : {}),
    };
  }

  async function confirmVerification(ctx: WidgetContext, code: string) {
    const key = `otp:${ctx.customer.id}`;
    const raw = await redis.client.get(key);
    if (!raw) throw new AppException(400, 'code_expired', 'The code has expired. Please ask for a new one.');
    const pending = JSON.parse(raw) as {
      codeHash: string;
      email: string;
      attempts: number;
    };
    if (pending.attempts >= OTP_MAX_ATTEMPTS) {
      await redis.client.del(key);
      throw new AppException(400, 'code_expired', 'Too many wrong codes. Please ask for a new one.');
    }
    if (!safeEqual(sha256(code.trim()), pending.codeHash)) {
      pending.attempts += 1;
      await redis.client.set(key, JSON.stringify(pending), 'KEEPTTL');
      throw new AppException(400, 'wrong_code', "That code isn't right. Please check and try again.");
    }
    await redis.client.del(key);
    const updated = await verifyCustomer(ctx.customer, pending.email);
    await audit.record({
      storeId: ctx.store.id,
      actorType: 'customer',
      actorId: ctx.customer.id,
      action: 'customer.verified',
      details: { method: 'otp' },
    });
    return { customer: customerView(updated) };
  }

  // --- confirmations (the shopper pressed Confirm / Cancel on a card) -------------------

  async function decide(ctx: WidgetContext, conversationId: string, confirmationId: string, decision: 'approve' | 'reject') {
    const conversation = await conversationsService.getForCustomer(ctx.customer, conversationId);
    const shopper = conversationsService.shopper(ctx.store, ctx.customer);
    let execution;
    try {
      execution = await ai.decideConfirmation(shopper, confirmationId, decision);
    } catch (error) {
      await conversationsService.markConfirmation(conversation.id, confirmationId, 'failed');
      throw error;
    }
    const ok = execution.status === 'succeeded';
    const state = decision === 'reject' ? 'rejected' : ok ? 'approved' : 'failed';
    await conversationsService.markConfirmation(conversation.id, confirmationId, state);
    const output = (execution.output ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    let text: string;
    if (decision === 'reject') text = 'Okay, I have not made any changes.';
    else if (!ok) text = `Sorry, that didn't work: ${output.error ?? 'please try again or ask for a person.'}`;
    else if (output.return) text = `Done! Return ${output.return.returnNumber} has been requested. ${output.return.nextSteps ?? ''}`.trim();
    else if (output.order) text = `Done! Order #${output.order.orderNumber} has been cancelled.`;
    else text = 'Done!';
    const cards = output.return
      ? [{ type: 'return', return: output.return }]
      : output.order
        ? [{ type: 'order', order: output.order }]
        : [];
    const message = await conversationsService.addMessage(conversation, 'ai', text, { cards });
    // Tell the AI what happened, so it doesn't offer the same action again.
    await ai
      .appendMessages(shopper, conversation.id, [
        {
          role: 'assistant',
          author: 'system',
          content: `[The shopper ${decision === 'reject' ? 'declined' : 'confirmed'} the action. ${text}]`,
        },
      ])
      .catch(() => undefined);
    return { status: execution.status, message };
  }
  return {
    registerSocketOwnership,
    storeByKey,
    publicConfig,
    fromToken,
    session,
    customerView,
    startVerification,
    confirmVerification,
    decide,
  };
}

export type WidgetService = ReturnType<typeof createWidgetService>;
