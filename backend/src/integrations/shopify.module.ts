import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  Param,
  Post,
  type RawBodyRequest,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { SkipThrottle } from '@nestjs/throttler';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq } from 'drizzle-orm';
import type { Request } from 'express';
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CatalogService, type ProductInput } from '../catalog/catalog.service.js';
import { toMinor } from '../catalog/views.js';
import { decrypt, encrypt, safeEqual } from '../common/crypto.js';
import type { Database } from '../db/database.js';
import { integrations, type OrderStatus, orders, type Store, stores } from '../db/schema.js';
import { CurrentStore, StoreAccessGuard, StoreRole } from '../stores/store-access.guard.js';

export const SHOPIFY_API_VERSION = '2025-10';
const MAX_PAGES = 20; // 250 per page: up to 5000 products/orders per sync

/* eslint-disable @typescript-eslint/no-explicit-any */
type ShopifyProduct = any;
type ShopifyOrder = any;

export function mapProduct(p: ShopifyProduct, shop: string): ProductInput[] {
  const description = String(p.body_html ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 5000);
  return (p.variants ?? []).map((v: any) => ({
    sku: String(v.sku || `shopify-${v.id}`).slice(0, 64),
    title: (p.variants.length > 1 && v.title && v.title !== 'Default Title' ? `${p.title} - ${v.title}` : p.title).slice(0, 200),
    description,
    category: p.product_type || null,
    price: Number(v.price) || 0,
    stock: Math.max(0, Number(v.inventory_quantity) || 0),
    url: p.handle ? `https://${shop}/products/${p.handle}` : null,
    imageUrl: p.image?.src ?? null,
    active: p.status ? p.status === 'active' : true,
  }));
}

export function mapOrderStatus(o: ShopifyOrder): OrderStatus {
  if (o.cancelled_at) return 'cancelled';
  if (o.financial_status === 'refunded') return 'returned';
  const shipment = o.fulfillments?.[0]?.shipment_status;
  if (shipment === 'delivered') return 'delivered';
  if (o.fulfillment_status === 'fulfilled' || o.fulfillment_status === 'partial') return 'shipped';
  return 'confirmed';
}

@Injectable()
export class ShopifyService {
  private readonly logger = new Logger(ShopifyService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly catalog: CatalogService,
  ) {}

  private async call(shop: string, token: string, path: string) {
    const response = await fetch(`https://${shop}/admin/api/${SHOPIFY_API_VERSION}/${path}`, {
      headers: { 'X-Shopify-Access-Token': token, Accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 401 || response.status === 403) throw new BadRequestException('Shopify rejected the access token.');
    if (!response.ok) throw new BadRequestException(`Shopify answered ${response.status}.`);
    const next = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get('link') ?? '')?.[1];
    return { body: await response.json(), next: next?.split(`/admin/api/${SHOPIFY_API_VERSION}/`)[1] };
  }

  private async *pages(shop: string, token: string, path: string, key: string) {
    let current: string | undefined = path;
    for (let page = 0; current && page < MAX_PAGES; page++) {
      const { body, next } = await this.call(shop, token, current);
      yield (body[key] ?? []) as any[];
      current = next;
    }
  }

  async connect(store: Store, input: { shopDomain: string; accessToken: string; webhookSecret?: string }) {
    const shop = input.shopDomain.toLowerCase();
    await this.call(shop, input.accessToken, 'shop.json'); // fails fast on a bad token or domain
    const config = {
      shopDomain: shop,
      accessTokenEncrypted: encrypt(input.accessToken),
      webhookSecretEncrypted: input.webhookSecret ? encrypt(input.webhookSecret) : null,
    };
    await this.db
      .insert(integrations)
      .values({ storeId: store.id, kind: 'shopify', config })
      .onConflictDoUpdate({ target: [integrations.storeId, integrations.kind], set: { config, status: 'connected', lastError: null } });
    return this.sync(store);
  }

  async get(store: Store) {
    const [row] = await this.db.select().from(integrations).where(and(eq(integrations.storeId, store.id), eq(integrations.kind, 'shopify')));
    return row ?? null;
  }

  async sync(store: Store) {
    const row = await this.get(store);
    if (!row) throw new NotFoundException('Shopify is not connected.');
    const shop = row.config.shopDomain;
    const token = decrypt(row.config.accessTokenEncrypted);
    let productCount = 0;
    let orderCount = 0;
    try {
      for await (const batch of this.pages(shop, token, 'products.json?limit=250', 'products')) {
        productCount += await this.catalog.upsertProducts(store, batch.flatMap((p) => mapProduct(p, shop)));
      }
      for await (const batch of this.pages(shop, token, 'orders.json?status=any&limit=250', 'orders')) {
        for (const o of batch) orderCount += (await this.upsertOrder(store, o)) ? 1 : 0;
      }
      await this.db.update(integrations).set({ lastSyncAt: new Date(), status: 'connected', lastError: null }).where(eq(integrations.id, row.id));
    } catch (error) {
      await this.db.update(integrations).set({ status: 'error', lastError: (error as Error).message.slice(0, 500) }).where(eq(integrations.id, row.id));
      throw error;
    }
    return { products: productCount, orders: orderCount };
  }

  /** Insert or update one Shopify order. Orders without an email can't be matched to shoppers and are skipped. */
  async upsertOrder(store: Store, o: ShopifyOrder): Promise<boolean> {
    const email = (o.email || o.customer?.email || '').toLowerCase();
    if (!email) return false;
    const customer = await this.catalog.customerForEmail(store, email, [o.customer?.first_name, o.customer?.last_name].filter(Boolean).join(' ') || null);
    const fulfillment = o.fulfillments?.[0];
    const values = {
      storeId: store.id,
      customerId: customer.id,
      customerEmail: email,
      orderNumber: String(o.order_number ?? o.name ?? o.id).replace(/^#/, ''),
      status: mapOrderStatus(o),
      paymentStatus: (o.financial_status === 'paid' ? 'paid' : o.financial_status === 'refunded' ? 'refunded' : 'pending') as 'paid',
      totalMinor: toMinor(Number(o.total_price) || 0),
      currency: o.currency || store.currency,
      items: (o.line_items ?? []).map((l: any) => ({ sku: String(l.sku || l.variant_id || l.id), title: String(l.name ?? l.title), quantity: Number(l.quantity) || 1, priceMinor: toMinor(Number(l.price) || 0) })),
      shippingAddress: o.shipping_address ? { city: o.shipping_address.city ?? '', pincode: o.shipping_address.zip ?? '', state: o.shipping_address.province ?? undefined, country: o.shipping_address.country ?? undefined } : null,
      carrier: fulfillment?.tracking_company ?? null,
      trackingNumber: fulfillment?.tracking_number ?? null,
      trackingUrl: fulfillment?.tracking_url ?? null,
      placedAt: new Date(o.created_at ?? Date.now()),
      shippedAt: fulfillment?.created_at ? new Date(fulfillment.created_at) : null,
      cancelledAt: o.cancelled_at ? new Date(o.cancelled_at) : null,
      externalId: String(o.id),
    };
    await this.db
      .insert(orders)
      .values(values)
      .onConflictDoUpdate({
        target: [orders.storeId, orders.orderNumber],
        set: {
          status: values.status,
          paymentStatus: values.paymentStatus,
          carrier: values.carrier,
          trackingNumber: values.trackingNumber,
          trackingUrl: values.trackingUrl,
          shippedAt: values.shippedAt,
          cancelledAt: values.cancelledAt,
          items: values.items,
          totalMinor: values.totalMinor,
        },
      });
    return true;
  }

  async disconnect(store: Store) {
    await this.db.delete(integrations).where(and(eq(integrations.storeId, store.id), eq(integrations.kind, 'shopify')));
  }
}

/** Shopify signs webhooks: base64 HMAC-SHA256 of the raw body with the app's secret. */
export function verifyShopifyHmac(raw: Buffer, header: string | undefined, secret: string): boolean {
  if (!header) return false;
  return safeEqual(createHmac('sha256', secret).update(raw).digest('base64'), header);
}

@Controller('stores/:storeId/integrations/shopify')
@UseGuards(StoreAccessGuard)
export class ShopifyController {
  constructor(private readonly shopify: ShopifyService) {}

  @Get()
  @StoreRole('admin')
  async status(@CurrentStore() store: Store) {
    const row = await this.shopify.get(store);
    return row
      ? { connected: true, shopDomain: row.config.shopDomain, status: row.status, lastSyncAt: row.lastSyncAt, lastError: row.lastError, webhookUrl: `/api/webhooks/shopify/${store.id}` }
      : { connected: false };
  }

  @Post()
  @StoreRole('owner')
  @HttpCode(200)
  connect(
    @CurrentStore() store: Store,
    @Body({
      schema: z.object({
        shopDomain: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/, 'Use your-shop.myshopify.com'),
        accessToken: z.string().trim().min(10).max(200),
        webhookSecret: z.string().trim().min(10).max(200).optional(),
      }),
    })
    body: { shopDomain: string; accessToken: string; webhookSecret?: string },
  ) {
    return this.shopify.connect(store, body);
  }

  @Post('sync')
  @StoreRole('admin')
  @HttpCode(200)
  sync(@CurrentStore() store: Store) {
    return this.shopify.sync(store);
  }

  @Delete()
  @StoreRole('owner')
  @HttpCode(204)
  disconnect(@CurrentStore() store: Store) {
    return this.shopify.disconnect(store);
  }
}

@Public()
@SkipThrottle()
@Controller('webhooks/shopify')
export class ShopifyWebhookController {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly shopify: ShopifyService,
    private readonly catalog: CatalogService,
  ) {}

  @Post(':storeId')
  @HttpCode(200)
  async receive(
    @Param('storeId', { schema: z.uuid() }) storeId: string,
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-shopify-hmac-sha256') hmac?: string,
    @Headers('x-shopify-topic') topic?: string,
  ) {
    const [store] = await this.db.select().from(stores).where(eq(stores.id, storeId));
    const row = store ? await this.shopify.get(store) : null;
    const secret = row?.config.webhookSecretEncrypted ? decrypt(row.config.webhookSecretEncrypted) : null;
    if (!store || !row || !secret || !req.rawBody || !verifyShopifyHmac(req.rawBody, hmac, secret)) {
      throw new UnauthorizedException('Invalid webhook signature.');
    }
    const payload = JSON.parse(req.rawBody.toString('utf8'));
    if (topic?.startsWith('orders/')) await this.shopify.upsertOrder(store, payload);
    if (topic === 'products/create' || topic === 'products/update') {
      await this.catalog.upsertProducts(store, mapProduct(payload, row.config.shopDomain));
    }
    return { ok: true };
  }
}

@Module({
  imports: [CatalogModule],
  controllers: [ShopifyController, ShopifyWebhookController],
  providers: [ShopifyService],
})
export class ShopifyModule {}
