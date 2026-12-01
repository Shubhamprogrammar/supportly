import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createPasswordHasher } from '../src/auth/password.js';
import { createContext } from '../src/context.js';
import { createDatabase, runMigrations } from '../src/db/database.js';
import { customers } from '../src/db/schema.js';

/**
 * Live order lookup end to end: a fake store system (signature-checking, like docs/live-lookup.md
 * asks) and the internal API the AI's tools call.
 */
const database = createDatabase(process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/support_test');
const ctx = createContext(database.db, { hasher: createPasswordHasher({ logN: 10, r: 8, p: 1 }) });
const app = createApp(ctx);
const ORIGIN = 'http://localhost:3000';
const KEY = { 'X-Internal-Key': process.env.INTERNAL_API_KEY! };
const day = 86_400_000;

// --- the fake store system ---------------------------------------------------------------
let secret = '';
let mode: 'ok' | 'down' | 'garbage' = 'ok';
const calls: Array<{ method: string; target: string; body: string }> = [];
const ORDERS: Record<string, Record<string, unknown>> = {
  '5001': {
    orderNumber: '5001', status: 'delivered', placedAt: new Date(Date.now() - 6 * day).toISOString(), total: 2499, currency: 'INR',
    items: [{ sku: 'TEE-1', title: 'Cotton Tee', quantity: 1, price: 2499 }],
    fulfillment: { carrier: 'Delhivery', trackingNumber: 'DL1', trackingUrl: 'https://track.example/DL1', shippedAt: new Date(Date.now() - 4 * day).toISOString(), deliveredAt: new Date(Date.now() - 2 * day).toISOString() },
    shippingAddress: { city: 'Pune', pincode: '411001', line1: 'not passed on' },
    internalNote: 'ignored',
  },
  '5002': { orderNumber: '5002', status: 'confirmed', placedAt: new Date().toISOString(), total: 999, currency: 'INR', items: [{ sku: 'SOCK-1', title: 'Socks', quantity: 1, price: 999 }] },
};
const OWNER = 'asha@example.com';
let store: Server;

function verified(method: string, target: string, body: string, headers: Record<string, string | string[] | undefined>) {
  const ts = Number(headers['supportly-timestamp']);
  const given = String(headers['supportly-signature'] ?? '');
  const expected = `v1=${createHmac('sha256', secret).update(`${ts}.${method}.${target}.${body}`).digest('hex')}`;
  return Math.abs(Date.now() / 1000 - ts) < 300 && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

beforeAll(async () => {
  await runMigrations(database.db);
  store = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const send = (status: number, data: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(typeof data === 'string' ? data : JSON.stringify(data));
      };
      calls.push({ method: req.method!, target: req.url!, body });
      if (!verified(req.method!, req.url!, body, req.headers)) return send(401, { error: { message: 'bad signature' } });
      if (mode === 'down') return send(500, 'oops');
      if (mode === 'garbage') return send(200, { items: [{ orderNumber: '5001', status: 'teleported' }] });
      const url = new URL(req.url!, 'http://x');
      const email = url.searchParams.get('email') ?? (body ? (JSON.parse(body) as { email: string }).email : '');
      const mine = email === OWNER;
      const parts = url.pathname.split('/').filter(Boolean); // api, orders, [n], [action]
      if (req.method === 'GET' && parts.length === 2) return send(200, { items: mine ? Object.values(ORDERS) : [] });
      const order = mine ? ORDERS[parts[2]] : undefined;
      if (!order) return send(404, { error: { message: 'Order not found.' } });
      if (req.method === 'GET') return send(200, order);
      if (parts[3] === 'cancel') return send(200, { ...order, status: 'cancelled' });
      if (parts[3] === 'returns') return send(201, { returnNumber: `RET-${String(order.orderNumber)}`, status: 'requested' });
      send(404, {});
    });
  });
  await new Promise<void>((r) => store.listen(0, '127.0.0.1', r));
});

afterAll(async () => {
  store.close();
  await ctx.redis.close();
  await database.close();
});

async function setup() {
  const agent = request.agent(app);
  await agent.post('/auth/register').set('Origin', ORIGIN).send({ email: `o-${randomUUID()}@test.dev`, name: 'Owner', password: 'a-good-password' });
  const created = await agent.post('/stores').set('Origin', ORIGIN).send({ name: 'Live Shop' });
  const storeId = created.body.id as string;
  const baseUrl = `http://127.0.0.1:${(store.address() as AddressInfo).port}/api`;
  const saved = await agent.put(`/stores/${storeId}/integrations/live-lookup`).set('Origin', ORIGIN).send({ baseUrl: `${baseUrl}/`, enabled: true });
  secret = saved.body.secret;
  const shop = await ctx.stores.findById(storeId);
  const customer = await ctx.catalog.customerForEmail(shop, OWNER, 'Asha');
  await database.db.update(customers).set({ emailVerifiedAt: new Date() }).where(eq(customers.id, customer.id));
  const unverified = await ctx.catalog.customerForEmail(shop, `nobody-${randomUUID()}@example.com`);
  const ai = (path: string) => `/internal/stores/${storeId}/customers/${customer.id}${path}`;
  return { agent, storeId, baseUrl, saved, customerId: customer.id, unverifiedId: unverified.id, ai };
}

describe('live order lookup', () => {
  it('is set up from the dashboard: secret once, then hidden', async () => {
    const { agent, storeId, baseUrl, saved } = await setup();
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ configured: true, enabled: true, baseUrl });
    expect(saved.body.secret).toMatch(/^whsec_/);
    const settings = await agent.get(`/stores/${storeId}/integrations/live-lookup`);
    expect(settings.body.secret).toBeUndefined();
    const again = await agent.put(`/stores/${storeId}/integrations/live-lookup`).set('Origin', ORIGIN).send({ baseUrl, enabled: true });
    expect(again.body.secret).toBeUndefined(); // the secret is only created once
    const test = await agent.post(`/stores/${storeId}/integrations/live-lookup/test`).set('Origin', ORIGIN);
    expect(test.body).toMatchObject({ ok: true, status: 200, error: null });
    expect((await agent.put(`/stores/${storeId}/integrations/live-lookup`).set('Origin', ORIGIN).send({ baseUrl: 'not a url', enabled: true })).status).toBe(400);
  });

  it("answers the AI's order questions from the store's system, for the verified email only", async () => {
    const { ai } = await setup();
    calls.length = 0;
    const list = await request(app).get(`${ai('/orders')}?limit=5`).set(KEY);
    expect(list.status).toBe(200);
    expect(list.body.items.map((o: { orderNumber: string }) => o.orderNumber)).toEqual(['5001', '5002']);
    expect(calls[0].target).toBe(`/api/orders?email=${encodeURIComponent(OWNER)}&limit=5`);

    const one = await request(app).get(ai('/orders/%235001')).set(KEY);
    expect(one.body).toMatchObject({ orderNumber: '5001', status: 'delivered', canCancel: false, fulfillment: { carrier: 'Delhivery' } });
    expect(one.body.shippingAddress).toEqual({ city: 'Pune', pincode: '411001' }); // street not passed on
    expect(one.body.internalNote).toBeUndefined();
    expect((await request(app).get(ai('/orders/9999')).set(KEY)).status).toBe(404);
  });

  it('refuses unverified shoppers before asking the store', async () => {
    const { storeId, unverifiedId } = await setup();
    calls.length = 0;
    const res = await request(app).get(`/internal/stores/${storeId}/customers/${unverifiedId}/orders`).set(KEY);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('verification_required');
    expect(calls).toHaveLength(0);
  });

  it("applies the store's rules, then forwards returns and cancellations", async () => {
    const { ai } = await setup();
    const eligible = await request(app).get(ai('/orders/5001/return-eligibility')).set(KEY);
    expect(eligible.body).toMatchObject({ orderNumber: '5001', eligible: true });
    const notYet = await request(app).get(ai('/orders/5002/return-eligibility')).set(KEY);
    expect(notYet.body.eligible).toBe(false);

    const ret = await request(app).post(ai('/orders/5001/returns')).set(KEY).send({ reason: 'Too small', itemSkus: ['TEE-1'] });
    expect(ret.status).toBe(201);
    expect(ret.body).toMatchObject({ returnNumber: 'RET-5001', orderNumber: '5001', status: 'requested' });
    const wrongItem = await request(app).post(ai('/orders/5001/returns')).set(KEY).send({ reason: 'x', itemSkus: ['NOPE'] });
    expect(wrongItem.status).toBe(422);

    calls.length = 0;
    const shipped = await request(app).post(ai('/orders/5001/cancel')).set(KEY).send({ reason: 'Changed my mind' });
    expect(shipped.status).toBe(409); // delivered: refused by Supportly's rules, the store isn't asked to cancel
    expect(calls.some((c) => c.target.endsWith('/cancel'))).toBe(false);
    const cancelled = await request(app).post(ai('/orders/5002/cancel')).set(KEY).send({ reason: 'Changed my mind' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toMatchObject({ orderNumber: '5002', status: 'cancelled' });
  });

  it('tells the shopper when the store system is down or answers nonsense, and records it', async () => {
    const { agent, storeId, ai } = await setup();
    try {
      mode = 'down';
      const down = await request(app).get(ai('/orders')).set(KEY);
      expect(down.status).toBe(503);
      expect(down.body.error.code).toBe('store_unavailable');
      mode = 'garbage';
      expect((await request(app).get(ai('/orders')).set(KEY)).status).toBe(503);
    } finally {
      mode = 'ok';
    }
    await new Promise((r) => setTimeout(r, 50)); // the result is recorded in the background
    expect((await agent.get(`/stores/${storeId}/integrations/live-lookup`)).body.lastError).toMatch(/unexpected shape/);
  });

  it('checks the widget one-time code request against the store system', async () => {
    const { storeId } = await setup();
    const shop = await ctx.stores.findById(storeId);
    expect(await ctx.orderLookup.orderBelongsTo(shop, '#5001', OWNER)).toBe(true);
    expect(await ctx.orderLookup.orderBelongsTo(shop, '5001', 'someone@else.com')).toBe(false);
  });

  it('goes back to the stored orders when switched off', async () => {
    const { agent, storeId, baseUrl, ai } = await setup();
    await agent.put(`/stores/${storeId}/integrations/live-lookup`).set('Origin', ORIGIN).send({ baseUrl, enabled: false });
    calls.length = 0;
    const list = await request(app).get(ai('/orders')).set(KEY);
    expect(list.body.items).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});
