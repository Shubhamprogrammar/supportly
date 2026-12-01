import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyStripeSignature } from '../billing/billing.service.js';
import { cardsFrom } from '../conversations/conversations.service.js';
import { mapOrderStatus, mapProduct, verifyShopifyHmac } from '../integrations/shopify.service.js';
import { decrypt, encrypt, hmacHex, safeEqual } from './crypto.js';

describe('crypto', () => {
  it('round-trips secrets and detects tampering', () => {
    const sealed = encrypt('shpat_secret');
    expect(sealed).not.toContain('shpat');
    expect(decrypt(sealed)).toBe('shpat_secret');
    const [iv, tag, data] = sealed.split('.');
    expect(() => decrypt([iv, tag, data.slice(0, -2) + 'AA'].join('.'))).toThrow();
  });

  it('compares in constant time and handles different lengths', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});

describe('webhook signatures', () => {
  it('accepts a fresh Stripe signature and rejects stale or forged ones', () => {
    const body = Buffer.from('{"type":"checkout.session.completed"}');
    const t = Math.floor(Date.now() / 1000);
    const header = `t=${t},v1=${hmacHex('whsec', `${t}.${body.toString()}`)}`;
    expect(verifyStripeSignature(body, header, 'whsec')).toBe(true);
    expect(verifyStripeSignature(body, header, 'other')).toBe(false);
    expect(verifyStripeSignature(body, header, 'whsec', Date.now() + 10 * 60_000)).toBe(false);
    expect(verifyStripeSignature(body, undefined, 'whsec')).toBe(false);
  });

  it('checks Shopify HMACs over the raw body', () => {
    const body = Buffer.from('{"id":1}');
    const good = createHmac('sha256', 'shh').update(body).digest('base64');
    expect(verifyShopifyHmac(body, good, 'shh')).toBe(true);
    expect(verifyShopifyHmac(Buffer.from('{"id":2}'), good, 'shh')).toBe(false);
  });
});

describe('shopify mapping', () => {
  it('maps variants to products and fulfilment to a status', () => {
    const products = mapProduct(
      { title: 'Runner', handle: 'runner', body_html: '<p>Fast <b>shoe</b></p>', product_type: 'Shoes', variants: [{ id: 1, sku: 'R-9', title: 'UK 9', price: '1999.00', inventory_quantity: 3 }, { id: 2, sku: '', title: 'UK 10', price: '1999.00', inventory_quantity: -1 }] },
      'acme.myshopify.com',
    );
    expect(products.map((p) => [p.sku, p.title, p.stock])).toEqual([
      ['R-9', 'Runner - UK 9', 3],
      ['shopify-2', 'Runner - UK 10', 0],
    ]);
    expect(products[0].description).toBe('Fast shoe');
    expect(mapOrderStatus({ cancelled_at: '2026-01-01' })).toBe('cancelled');
    expect(mapOrderStatus({ fulfillment_status: 'fulfilled', fulfillments: [{ shipment_status: 'delivered' }] })).toBe('delivered');
    expect(mapOrderStatus({ fulfillment_status: 'fulfilled' })).toBe('shipped');
    expect(mapOrderStatus({})).toBe('confirmed');
  });
});

describe('cardsFrom', () => {
  it('turns tool results into widget cards', () => {
    const cards = cardsFrom([
      { execution_id: '1', tool: 'get_order_status', status: 'failed', error_code: 'verification_required', confirmation: null, display: null },
      { execution_id: '2', tool: 'start_return', status: 'awaiting_confirmation', error_code: null, confirmation: { confirmation_id: 'c1', summary: 'Start a return', expires_at: 'x' }, display: null },
      { execution_id: '3', tool: 'search_products', status: 'succeeded', error_code: null, confirmation: null, display: { type: 'products', items: [] } },
    ]);
    expect(cards.map((c) => c.type)).toEqual(['verify', 'confirmation', 'products']);
    expect(cards[1]).toMatchObject({ confirmationId: 'c1', state: 'pending' });
  });
});
