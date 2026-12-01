import { eq } from 'drizzle-orm';
import { hmacHex, safeEqual } from '../common/crypto.js';
import { config } from '../config.js';
import type { StaffUser } from '../auth/auth.types.js';
import type { AuditService } from '../common/audit.service.js';
import type { ConversationsService } from '../conversations/conversations.service.js';
import type { Database } from '../db/database.js';
import { type Plan, type Store, stores } from '../db/schema.js';
import { BadRequestError, ForbiddenError } from '../http/errors.js';
import { createLogger } from '../http/logger.js';
import { PLAN_LIMITS } from '../stores/defaults.js';

const PAID: Exclude<Plan, 'free'>[] = ['starter', 'growth'];

function priceFor(plan: Exclude<Plan, 'free'>) {
  return plan === 'starter' ? config().STRIPE_PRICE_STARTER : config().STRIPE_PRICE_GROWTH;
}

/** Calls Stripe's REST API with form encoding (no SDK needed). */
async function stripe(path: string, params: Record<string, string>) {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config().STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const data = await response.json();
  if (!response.ok) throw new BadRequestError(data?.error?.message ?? 'Stripe request failed.');
  return data;
}

/** Stripe-Signature: t=<unix>,v1=<hex HMAC of "<t>.<raw body>">. Rejects stale events (5 min). */
export function verifyStripeSignature(raw: Buffer, header: string | undefined, secret: string, now = Date.now()): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
  const t = Number(parts.t);
  if (!t || Math.abs(now / 1000 - t) > 300) return false;
  const expected = hmacHex(secret, `${t}.${raw.toString('utf8')}`);
  return header
    .split(',')
    .filter((p) => p.startsWith('v1='))
    .some((p) => safeEqual(p.slice(3), expected));
}

/**
 * Plans and Stripe billing. Without STRIPE_SECRET_KEY (development only), plans switch immediately.
 * Upgrades go through Stripe Checkout; Stripe's webhook then sets the plan.
 */
export function createBillingService(db: Database, conversations: ConversationsService, audit: AuditService) {
  const logger = createLogger('Billing');


  /** The current plan, this month's usage and the plans on offer. */
  async function overview(store: Store) {
    return {
      plan: store.plan,
      usage: { conversationsThisMonth: await conversations.monthlyUsage(store.id), limit: PLAN_LIMITS[store.plan].conversations },
      plans: Object.entries(PLAN_LIMITS).map(([id, p]) => ({ id, ...p })),
      stripeConfigured: Boolean(config().STRIPE_SECRET_KEY),
    };
  }

  /** Upgrade: a Stripe Checkout link, or (development without Stripe) an immediate switch. */
  async function checkout(store: Store, user: StaffUser, plan: Plan): Promise<{ plan: Plan; url: string | null }> {
    if (!config().STRIPE_SECRET_KEY) {
      if (config().NODE_ENV === 'production') throw new ForbiddenError('Billing is not configured.');
      await db.update(stores).set({ plan }).where(eq(stores.id, store.id));
      await audit.record({ storeId: store.id, actorType: 'user', actorId: user.id, action: 'billing.plan_changed', details: { plan, via: 'dev' } });
      return { plan, url: null };
    }
    if (plan === 'free') throw new BadRequestError('To downgrade, cancel your subscription in the billing portal.');
    const price = priceFor(plan);
    if (!price) throw new BadRequestError(`No Stripe price is configured for the ${plan} plan.`);
    const session = await stripe('checkout/sessions', {
      mode: 'subscription',
      'line_items[0][price]': price,
      'line_items[0][quantity]': '1',
      success_url: `${config().WEB_ORIGIN}/stores/${store.id}/billing?upgraded=1`,
      cancel_url: `${config().WEB_ORIGIN}/stores/${store.id}/billing`,
      client_reference_id: store.id,
      'metadata[storeId]': store.id,
      'metadata[plan]': plan,
      'subscription_data[metadata][storeId]': store.id,
      'subscription_data[metadata][plan]': plan,
      customer_email: user.email,
    });
    return { plan: store.plan, url: session.url as string };
  }

  /** A Stripe webhook: checks the signature over the raw body, then applies the event to the store's plan. */
  async function handleWebhook(raw: Buffer | undefined, signature: string | undefined): Promise<void> {
    const secret = config().STRIPE_WEBHOOK_SECRET;
    if (!secret || !raw || !verifyStripeSignature(raw, signature, secret)) throw new BadRequestError('Invalid signature.');
    const event = JSON.parse(raw.toString('utf8')) as { type: string; data: { object: Record<string, any> } }; // eslint-disable-line @typescript-eslint/no-explicit-any
    const object = event.data.object;
    const storeId = object.metadata?.storeId as string | undefined;
    const plan = object.metadata?.plan as Plan | undefined;
    if (!storeId) return;
    if (event.type === 'checkout.session.completed' && plan && PAID.includes(plan as never)) {
      await db
        .update(stores)
        .set({ plan, stripeCustomerId: object.customer ?? null, stripeSubscriptionId: object.subscription ?? null })
        .where(eq(stores.id, storeId));
    } else if (event.type === 'customer.subscription.deleted') {
      await db.update(stores).set({ plan: 'free', stripeSubscriptionId: null }).where(eq(stores.id, storeId));
    } else if (event.type === 'customer.subscription.updated' && plan && object.status === 'active') {
      await db.update(stores).set({ plan }).where(eq(stores.id, storeId));
    }
    logger.log(`stripe ${event.type} for store ${storeId}`);
  }
  return { overview, checkout, handleWebhook };
}

export type BillingService = ReturnType<typeof createBillingService>;
