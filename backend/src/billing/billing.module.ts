import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Logger,
  Module,
  Post,
  type RawBodyRequest,
  Req,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { SkipThrottle } from '@nestjs/throttler';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import type { Request } from 'express';
import { z } from 'zod';
import type { StaffUser } from '../auth/auth.types.js';
import { AuditService } from '../common/audit.service.js';
import { hmacHex, safeEqual } from '../common/crypto.js';
import { config } from '../config.js';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { ConversationsService } from '../conversations/conversations.service.js';
import type { Database } from '../db/database.js';
import { type Plan, type Store, stores } from '../db/schema.js';
import { PLAN_LIMITS } from '../stores/defaults.js';
import { CurrentStore, StoreAccessGuard, StoreRole } from '../stores/store-access.guard.js';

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
  if (!response.ok) throw new BadRequestException(data?.error?.message ?? 'Stripe request failed.');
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

@Controller('stores/:storeId/billing')
@UseGuards(StoreAccessGuard)
export class BillingController {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly conversations: ConversationsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @StoreRole('agent')
  async overview(@CurrentStore() store: Store) {
    return {
      plan: store.plan,
      usage: { conversationsThisMonth: await this.conversations.monthlyUsage(store.id), limit: PLAN_LIMITS[store.plan].conversations },
      plans: Object.entries(PLAN_LIMITS).map(([id, p]) => ({ id, ...p })),
      stripeConfigured: Boolean(config().STRIPE_SECRET_KEY),
    };
  }

  /** Upgrade: a Stripe Checkout link, or (development without Stripe) an immediate switch. */
  @Post('checkout')
  @StoreRole('owner')
  @HttpCode(200)
  async checkout(
    @CurrentStore() store: Store,
    @CurrentUser() user: StaffUser,
    @Body({ schema: z.object({ plan: z.enum(['free', 'starter', 'growth']) }) }) body: { plan: Plan },
  ) {
    if (!config().STRIPE_SECRET_KEY) {
      if (config().NODE_ENV === 'production') throw new ForbiddenException('Billing is not configured.');
      await this.db.update(stores).set({ plan: body.plan }).where(eq(stores.id, store.id));
      await this.audit.record({ storeId: store.id, actorType: 'user', actorId: user.id, action: 'billing.plan_changed', details: { plan: body.plan, via: 'dev' } });
      return { plan: body.plan, url: null };
    }
    if (body.plan === 'free') throw new BadRequestException('To downgrade, cancel your subscription in the billing portal.');
    const price = priceFor(body.plan);
    if (!price) throw new BadRequestException(`No Stripe price is configured for the ${body.plan} plan.`);
    const session = await stripe('checkout/sessions', {
      mode: 'subscription',
      'line_items[0][price]': price,
      'line_items[0][quantity]': '1',
      success_url: `${config().WEB_ORIGIN}/stores/${store.id}/billing?upgraded=1`,
      cancel_url: `${config().WEB_ORIGIN}/stores/${store.id}/billing`,
      client_reference_id: store.id,
      'metadata[storeId]': store.id,
      'metadata[plan]': body.plan,
      'subscription_data[metadata][storeId]': store.id,
      'subscription_data[metadata][plan]': body.plan,
      customer_email: user.email,
    });
    return { plan: store.plan, url: session.url as string };
  }
}

@Public()
@SkipThrottle()
@Controller('billing')
export class StripeWebhookController {
  private readonly logger = new Logger(StripeWebhookController.name);

  constructor(@InjectDrizzle() private readonly db: Database) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(@Req() req: RawBodyRequest<Request>, @Headers('stripe-signature') signature?: string) {
    const secret = config().STRIPE_WEBHOOK_SECRET;
    if (!secret || !req.rawBody || !verifyStripeSignature(req.rawBody, signature, secret)) {
      throw new BadRequestException('Invalid signature.');
    }
    const event = JSON.parse(req.rawBody.toString('utf8')) as { type: string; data: { object: Record<string, any> } }; // eslint-disable-line @typescript-eslint/no-explicit-any
    const object = event.data.object;
    const storeId = object.metadata?.storeId as string | undefined;
    const plan = object.metadata?.plan as Plan | undefined;
    if (!storeId) return { received: true };
    if (event.type === 'checkout.session.completed' && plan && PAID.includes(plan as never)) {
      await this.db
        .update(stores)
        .set({ plan, stripeCustomerId: object.customer ?? null, stripeSubscriptionId: object.subscription ?? null })
        .where(eq(stores.id, storeId));
    } else if (event.type === 'customer.subscription.deleted') {
      await this.db.update(stores).set({ plan: 'free', stripeSubscriptionId: null }).where(eq(stores.id, storeId));
    } else if (event.type === 'customer.subscription.updated' && plan && object.status === 'active') {
      await this.db.update(stores).set({ plan }).where(eq(stores.id, storeId));
    }
    this.logger.log(`stripe ${event.type} for store ${storeId}`);
    return { received: true };
  }
}

@Module({ imports: [ConversationsModule], controllers: [BillingController, StripeWebhookController] })
export class BillingModule {}
