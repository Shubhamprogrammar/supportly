import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createPasswordHasher } from '../src/auth/password.js';
import { createContext } from '../src/context.js';
import { hmacHex } from '../src/common/crypto.js';
import { createDatabase } from '../src/db/database.js';

/**
 * The HTTP API against a real PostgreSQL test database (TEST_DATABASE_URL, by default
 * `support_test` in the backend-db container). Each run uses fresh email addresses.
 */
const database = createDatabase(process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/support_test');
const ctx = createContext(database.db, { hasher: createPasswordHasher({ logN: 10, r: 8, p: 1 }) });
const app = createApp(ctx);

const ORIGIN = 'http://localhost:3000'; // WEB_ORIGIN: trusted for cookie writes

function signUp(email = `owner-${randomUUID()}@test.dev`) {
  const agent = request.agent(app);
  return agent
    .post('/auth/register')
    .set('Origin', ORIGIN)
    .send({ email, name: 'Owner', password: 'a-good-password' })
    .then((res) => ({ agent, res, email }));
}

afterAll(async () => {
  await ctx.redis.close();
  await database.close();
});

describe('auth', () => {
  it('registers, keeps the session cookie, and signs out', async () => {
    const { agent, res, email } = await signUp();
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email, name: 'Owner' });
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.headers['set-cookie'][0]).toMatch(/^sid=[\w-]{43}; Max-Age=\d+; Path=\/; HttpOnly; SameSite=Lax$/);

    expect((await agent.get('/auth/me')).body.user.email).toBe(email);
    expect((await agent.post('/auth/sign-out').set('Origin', ORIGIN)).status).toBe(204);
    expect((await agent.get('/auth/me')).status).toBe(401);
  });

  it('signs in with the right password only', async () => {
    const { email } = await signUp();
    const wrong = await request(app).post('/auth/sign-in').send({ email, password: 'nope-nope' });
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual({ error: { code: 'unauthenticated', message: 'Invalid email or password.' } });
    const right = await request(app).post('/auth/sign-in').send({ email: email.toUpperCase(), password: 'a-good-password' });
    expect(right.status).toBe(200);
  });

  it('rejects a duplicate email and invalid input with the error body', async () => {
    const { email } = await signUp();
    const again = await signUp(email);
    expect(again.res.status).toBe(409);
    expect(again.res.body.error.code).toBe('conflict');

    const bad = await request(app).post('/auth/register').send({ email: 'not-an-email', name: '', password: 'short' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('bad_request');
    expect(bad.body.error.message).toContain('email:');
    expect(bad.body.error.message).toContain('password:');
  });

  it('ignores the session cookie on a write from another site', async () => {
    const { agent } = await signUp();
    const res = await agent.post('/stores').set('Origin', 'https://evil.example').send({ name: 'Evil' });
    expect(res.status).toBe(401);
  });
});

describe('stores', () => {
  it('needs a signed-in user', async () => {
    expect((await request(app).get('/stores')).status).toBe(401);
  });

  it('creates a store and enforces membership and roles', async () => {
    const { agent } = await signUp();
    const created = await agent.post('/stores').set('Origin', ORIGIN).send({ name: 'Test Shoes' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: 'Test Shoes', role: 'owner', currency: 'INR' });
    const storeId = created.body.id as string;

    expect((await agent.get('/stores')).body.map((s: { id: string }) => s.id)).toContain(storeId);
    expect((await agent.get(`/stores/${storeId}`)).body.id).toBe(storeId);
    expect((await agent.get(`/stores/${storeId}/install`)).body.snippet).toContain('data-key="pk_');

    // Another user doesn't learn that the store exists.
    const stranger = await signUp();
    const hidden = await stranger.agent.get(`/stores/${storeId}`);
    expect(hidden.status).toBe(404);
    expect(hidden.body.error).toEqual({ code: 'not_found', message: 'Store not found.' });

    // An existing user is added as an agent straight away: they can read but not change settings.
    const added = await agent.post(`/stores/${storeId}/members`).set('Origin', ORIGIN).send({ email: stranger.email, role: 'agent' });
    expect(added.status).toBe(201);
    expect(added.body).toEqual({ added: true });
    expect((await stranger.agent.get(`/stores/${storeId}`)).body.role).toBe('agent');
    const denied = await stranger.agent.patch(`/stores/${storeId}`).set('Origin', ORIGIN).send({ name: 'Mine now' });
    expect(denied.status).toBe(403);

    // The Free plan has 2 seats, both taken now.
    const full = await agent.post(`/stores/${storeId}/members`).set('Origin', ORIGIN).send({ email: 'third@test.dev', role: 'agent' });
    expect(full.status).toBe(403);
    expect(full.body.error.message).toContain('2 seats');

    // After removing the agent, a new email gets an invite link (returned because SMTP isn't set in tests).
    expect((await agent.delete(`/stores/${storeId}/members/${(await stranger.agent.get('/auth/me')).body.user.id}`).set('Origin', ORIGIN)).status).toBe(204);
    const newcomer = `new-${randomUUID()}@test.dev`;
    const invited = await agent.post(`/stores/${storeId}/members`).set('Origin', ORIGIN).send({ email: newcomer, role: 'admin' });
    expect(invited.status).toBe(201);
    const token = String(invited.body.inviteLink).split('/invite/')[1];
    expect(token).toBeTruthy();
    const joiner = await signUp(newcomer);
    expect((await joiner.agent.post(`/invites/${token}/accept`).set('Origin', ORIGIN)).status).toBe(200);
    expect((await joiner.agent.get(`/stores/${storeId}`)).body.role).toBe('admin');

    expect((await agent.delete(`/stores/${storeId}`).set('Origin', ORIGIN)).status).toBe(204);
    expect((await agent.get(`/stores/${storeId}`)).status).toBe(404);
  });
});

describe('platform', () => {
  it('answers health checks and unknown routes', async () => {
    expect((await request(app).get('/health')).body).toEqual({ status: 'ok' });
    const missing = await request(app).get('/nope');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('not_found');
    expect((await request(app).get('/health')).headers['x-request-id']).toBeTruthy();
  });

  it('protects the internal API with the shared key', async () => {
    const id = randomUUID();
    expect((await request(app).get(`/internal/stores/${id}/ai-config`)).status).toBe(401);
    const res = await request(app).get(`/internal/stores/${id}/ai-config`).set('X-Internal-Key', process.env.INTERNAL_API_KEY!);
    expect(res.status).toBe(404);
  });

  it('limits sign-in attempts to 10 a minute per address', async () => {
    process.env.RATE_LIMITS = 'on';
    try {
      const limited = createApp(ctx); // a fresh app: fresh counters
      const attempt = () => request(limited).post('/auth/sign-in').send({ email: 'nobody@test.dev', password: 'x' });
      for (let i = 0; i < 10; i++) expect((await attempt()).status).toBe(401);
      const blocked = await attempt();
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe('rate_limited');
    } finally {
      process.env.RATE_LIMITS = 'off';
    }
  });

  it("lets any website read the widget's public settings, and nothing else", async () => {
    const { agent } = await signUp();
    const store = await agent.post('/stores').set('Origin', ORIGIN).send({ name: 'Cors Shop' });
    const shop = 'http://shop.example';
    const config = await request(app).get(`/v1/widget/config?key=${store.body.widgetKey}`).set('Origin', shop);
    expect(config.status).toBe(200);
    expect(config.headers['access-control-allow-origin']).toBe('*');
    expect(config.headers['access-control-allow-credentials']).toBeUndefined();
    // Everything else stays closed to other sites.
    const me = await request(app).get('/auth/me').set('Origin', shop);
    expect(me.headers['access-control-allow-origin']).not.toBe('*');
    expect(me.headers['access-control-allow-origin']).not.toBe(shop);
  });

  it('rejects a bad widget key and a malformed JSON body', async () => {
    expect((await request(app).get('/v1/widget/config?key=pk_unknown')).status).toBe(404);
    const res = await request(app).post('/auth/sign-in').set('Content-Type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error.message).toBe('The request body is not valid JSON.');
  });
});

describe('store features behind the services', () => {
  async function storeWithOwner() {
    const owner = await signUp();
    const store = await owner.agent.post('/stores').set('Origin', ORIGIN).send({ name: 'Feature Shop' });
    return { ...owner, storeId: store.body.id as string };
  }

  it('canned replies: create, list (store-scoped), delete', async () => {
    const { agent, storeId } = await storeWithOwner();
    const created = await agent.post(`/stores/${storeId}/canned-replies`).set('Origin', ORIGIN).send({ title: 'Hi', body: 'Hello there!' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ storeId, title: 'Hi', body: 'Hello there!' });
    expect((await agent.get(`/stores/${storeId}/canned-replies`)).body.map((r: { id: string }) => r.id)).toEqual([created.body.id]);

    const other = await storeWithOwner();
    expect((await other.agent.get(`/stores/${other.storeId}/canned-replies`)).body).toEqual([]);
    // Deleting through another store doesn't touch it.
    expect((await other.agent.delete(`/stores/${other.storeId}/canned-replies/${created.body.id}`).set('Origin', ORIGIN)).status).toBe(204);
    expect((await agent.get(`/stores/${storeId}/canned-replies`)).body).toHaveLength(1);

    expect((await agent.delete(`/stores/${storeId}/canned-replies/${created.body.id}`).set('Origin', ORIGIN)).status).toBe(204);
    expect((await agent.get(`/stores/${storeId}/canned-replies`)).body).toEqual([]);
  });

  it('inbox: empty list, missing conversation, a playground shopper reused per user', async () => {
    const { agent, storeId } = await storeWithOwner();
    expect((await agent.get(`/stores/${storeId}/conversations?status=needs_human`)).body).toEqual([]);
    expect((await agent.get(`/stores/${storeId}/conversations/${randomUUID()}`)).status).toBe(404);
    expect((await agent.get(`/stores/${storeId}/conversations?status=bogus`)).status).toBe(400);

    const first = await agent.post(`/stores/${storeId}/playground`).set('Origin', ORIGIN);
    const second = await agent.post(`/stores/${storeId}/playground`).set('Origin', ORIGIN);
    expect(first.status).toBe(200);
    const customerOf = (token: string) => ctx.tokens.verifyWidget(token);
    expect(customerOf(first.body.token)).toMatchObject({ storeId, test: true });
    expect(customerOf(second.body.token).customerId).toBe(customerOf(first.body.token).customerId);
  });

  it('analytics: zeros for a new store, with the plan usage', async () => {
    const { agent, storeId } = await storeWithOwner();
    const res = await agent.get(`/stores/${storeId}/analytics`);
    expect(res.status).toBe(200);
    expect(res.body.totals).toMatchObject({ conversations: 0, handedOff: 0, aiResolutionRate: null, returnsCreated: 0 });
    expect(res.body.usage).toEqual({ plan: 'free', conversationsThisMonth: 0, limit: 100 });
    expect(res.body.daily).toEqual([]);
    expect((await agent.get(`/stores/${storeId}/analytics?from=not-a-date`)).status).toBe(400);
  });

  it('billing: overview, owner-only plan switch without Stripe, signed webhooks only', async () => {
    const { agent, storeId } = await storeWithOwner();
    const overview = await agent.get(`/stores/${storeId}/billing`);
    expect(overview.body).toMatchObject({ plan: 'free', stripeConfigured: false, usage: { conversationsThisMonth: 0, limit: 100 } });
    expect(overview.body.plans.map((p: { id: string }) => p.id)).toEqual(['free', 'starter', 'growth']);

    const switched = await agent.post(`/stores/${storeId}/billing/checkout`).set('Origin', ORIGIN).send({ plan: 'starter' });
    expect(switched.status).toBe(200);
    expect(switched.body).toEqual({ plan: 'starter', url: null });
    expect((await agent.get(`/stores/${storeId}`)).body.plan).toBe('starter');

    const webhook = await request(app).post('/billing/webhook').set('Stripe-Signature', 't=1,v1=abc').send({ type: 'x' });
    expect(webhook.status).toBe(400);
    expect(webhook.body.error.message).toBe('Invalid signature.');
  });

  it('shopify: not connected, and unsigned webhooks are refused', async () => {
    const { agent, storeId } = await storeWithOwner();
    expect((await agent.get(`/stores/${storeId}/integrations/shopify`)).body).toEqual({ connected: false });
    const hook = await request(app).post(`/webhooks/shopify/${storeId}`).set('X-Shopify-Topic', 'orders/create').send({ id: 1 });
    expect(hook.status).toBe(401);
    expect((await request(app).post(`/webhooks/shopify/${randomUUID()}`).send({ id: 1 })).status).toBe(401);
  });

  it('internal API: store config, and malformed ids are "not found"', async () => {
    const { storeId } = await storeWithOwner();
    const key = { 'X-Internal-Key': process.env.INTERNAL_API_KEY! };
    const config = await request(app).get(`/internal/stores/${storeId}/ai-config`).set(key);
    expect(config.status).toBe(200);
    expect(config.body).toMatchObject({ storeId, storeName: 'Feature Shop', assistantName: 'Feature Assistant' });
    expect((await request(app).get('/internal/stores/not-a-uuid/ai-config').set(key)).status).toBe(404);
    const customer = await request(app).get(`/internal/stores/${storeId}/customers/nope/orders`).set(key);
    expect(customer.status).toBe(404);
    expect(customer.body.error.message).toBe('Customer not found.');
  });
});

describe('widget sessions with a signed-in identity', () => {
  async function storeKeys() {
    const owner = await signUp();
    const created = await owner.agent.post('/stores').set('Origin', ORIGIN).send({ name: 'Widget Shop' });
    const store = await owner.agent.get(`/stores/${created.body.id}`);
    return { widgetKey: store.body.widgetKey as string, secret: store.body.identitySecret as string };
  }
  const identity = (secret: string, email: string) => ({ email, hash: hmacHex(secret, email) });
  const session = (body: object) => request(app).post('/v1/widget/session').send(body);

  it("keeps each email's chat apart, and moves a guest chat into the account that signs in", async () => {
    const { widgetKey, secret } = await storeKeys();
    const a = `a-${randomUUID()}@test.dev`;
    const b = `b-${randomUUID()}@test.dev`;

    // A guest signs in as A: the same customer, now verified.
    const guest = await session({ widgetKey });
    const asA = await session({ widgetKey, token: guest.body.token, identity: identity(secret, a) });
    expect(asA.status).toBe(200);
    expect(asA.body.customer).toMatchObject({ id: guest.body.customer.id, verified: true });

    // B signs in on the same browser (A's token still stored): B gets a new customer, A is untouched.
    const asB = await session({ widgetKey, token: asA.body.token, identity: identity(secret, b) });
    expect(asB.body.customer.id).not.toBe(asA.body.customer.id);
    expect(asB.body.customer.verified).toBe(true);
    const againA = await session({ widgetKey, identity: identity(secret, a) });
    expect(againA.body.customer.id).toBe(asA.body.customer.id);

    // A wrong signature is refused.
    expect((await session({ widgetKey, identity: { email: a, hash: '0'.repeat(64) } })).status).toBe(401);
  });
});

describe('Store API (custom websites)', () => {
  async function storeWithKey() {
    const owner = await signUp();
    const created = await owner.agent.post('/stores').set('Origin', ORIGIN).send({ name: 'Api Shoes' });
    const storeId = created.body.id as string;
    const store = await ctx.stores.findById(storeId);
    await ctx.catalog.createProduct(store, { sku: 'RUN-1', title: 'Runner One', category: 'Running', price: 1999, stock: 2 });
    await ctx.catalog.createProduct(store, { sku: 'WALK-1', title: 'Walker One', category: 'Walking', price: 999.5, stock: 10 });
    await ctx.catalog.createProduct(store, { sku: 'OLD-1', title: 'Retired', category: 'Running', price: 500, stock: 5, active: false });
    const key = await owner.agent.post(`/stores/${storeId}/integrations/store-api`).set('Origin', ORIGIN);
    return { ...owner, storeId, key: key.body.key as string, keyResponse: key };
  }

  const api = (key: string) => ({
    get: (path: string) => request(app).get(`/v1/store-api${path}`).set('Authorization', `Bearer ${key}`),
    post: (path: string, data: object) => request(app).post(`/v1/store-api${path}`).set('Authorization', `Bearer ${key}`).send(data),
  });

  const order = (items: Array<{ sku: string; quantity: number }>, email = 'asha@example.com') => ({
    customer: { email, name: 'Asha Rao' },
    items,
    shippingAddress: { line1: '12 MG Road', city: 'Bengaluru', pincode: '560001' },
    paymentMethod: 'cod',
  });

  it('issues a key once, shows only its prefix, and needs it on every call', async () => {
    const { agent, storeId, key, keyResponse } = await storeWithKey();
    expect(keyResponse.status).toBe(201);
    expect(key).toMatch(/^sk_[\w-]{43}$/);
    expect((await agent.get(`/stores/${storeId}/integrations/store-api`)).body).toMatchObject({ enabled: true, keyPrefix: key.slice(0, 7) });
    expect(JSON.stringify((await agent.get(`/stores/${storeId}/integrations/store-api`)).body)).not.toContain(key);

    expect((await request(app).get('/v1/store-api/store')).status).toBe(401);
    expect((await api('sk_' + 'x'.repeat(43)).get('/store')).status).toBe(401);
    const info = await api(key).get('/store');
    expect(info.body).toMatchObject({ name: 'Api Shoes', currency: 'INR' });
    expect(info.body.widgetKey).toMatch(/^pk_/);
  });

  it('lists active products and categories, without internal fields', async () => {
    const { key } = await storeWithKey();
    const list = await api(key).get('/products');
    expect(list.body.items.map((p: { sku: string }) => p.sku)).toEqual(['RUN-1', 'WALK-1']);
    expect(list.body.items[1]).toEqual({
      sku: 'WALK-1', title: 'Walker One', description: '', category: 'Walking', price: 999.5, currency: 'INR',
      stock: 10, inStock: true, url: null, imageUrl: null,
    });
    expect((await api(key).get('/products?category=Running')).body.items).toHaveLength(1);
    expect((await api(key).get('/products?q=walk')).body.items[0].sku).toBe('WALK-1');
    expect((await api(key).get('/categories')).body.items).toEqual([{ name: 'Running', count: 1 }, { name: 'Walking', count: 1 }]);
    expect((await api(key).get('/products/OLD-1')).status).toBe(404);
  });

  it('places orders with catalogue prices, reserves stock, and refuses what it cannot fill', async () => {
    const { key, storeId } = await storeWithKey();
    const placed = await api(key).post('/orders', order([{ sku: 'RUN-1', quantity: 1 }, { sku: 'WALK-1', quantity: 2 }, { sku: 'RUN-1', quantity: 1 }]));
    expect(placed.status).toBe(201);
    expect(placed.body).toMatchObject({ orderNumber: '1001', status: 'confirmed', paymentStatus: 'cod', total: 1999 * 2 + 999.5 * 2 });
    expect(placed.body.items).toEqual([
      { sku: 'RUN-1', title: 'Runner One', quantity: 2, price: 1999 },
      { sku: 'WALK-1', title: 'Walker One', quantity: 2, price: 999.5 },
    ]);
    expect((await api(key).get('/products/RUN-1')).body).toMatchObject({ stock: 0, inStock: false });

    const short = await api(key).post('/orders', order([{ sku: 'WALK-1', quantity: 1 }, { sku: 'RUN-1', quantity: 1 }]));
    expect(short.status).toBe(409);
    expect(short.body.error).toMatchObject({ code: 'out_of_stock', details: { sku: 'RUN-1', available: 0 } });
    expect((await api(key).get('/products/WALK-1')).body.stock).toBe(8); // nothing reserved for the failed order

    const unknown = await api(key).post('/orders', order([{ sku: 'NOPE', quantity: 1 }]));
    expect(unknown.status).toBe(400);
    expect(unknown.body.error).toMatchObject({ code: 'unknown_product', details: { sku: 'NOPE' } });

    const next = await api(key).post('/orders', { ...order([{ sku: 'WALK-1', quantity: 1 }]), paymentMethod: 'prepaid' });
    expect(next.body).toMatchObject({ orderNumber: '1002', paymentStatus: 'paid' });

    // The order is a real store order: the dashboard and the AI see it.
    const store = await ctx.stores.findById(storeId);
    expect((await ctx.catalog.listOrders(store, { email: 'asha@example.com' })).map((o) => o.orderNumber).sort()).toEqual(['1001', '1002']);
  });

  it('handles simultaneous orders: unique numbers, never oversold', async () => {
    const { key } = await storeWithKey(); // WALK-1 has 10 in stock
    const results = await Promise.all(Array.from({ length: 5 }, () => api(key).post('/orders', order([{ sku: 'WALK-1', quantity: 3 }]))));
    const placed = results.filter((r) => r.status === 201);
    expect(placed).toHaveLength(3);
    expect(results.filter((r) => r.status === 409)).toHaveLength(2);
    expect(new Set(placed.map((r) => r.body.orderNumber)).size).toBe(3);
    expect((await api(key).get('/products/WALK-1')).body.stock).toBe(1);
  });

  it('shows orders only to the email they were placed with', async () => {
    const { key } = await storeWithKey();
    await api(key).post('/orders', order([{ sku: 'WALK-1', quantity: 1 }], 'Asha@Example.com'));
    expect((await api(key).get('/orders?email=asha@example.com')).body.items.map((o: { orderNumber: string }) => o.orderNumber)).toEqual(['1001']);
    expect((await api(key).get('/orders?email=someone@else.com')).body.items).toEqual([]);
    expect((await api(key).get('/orders/1001?email=asha@example.com')).status).toBe(200);
    expect((await api(key).get('/orders/1001?email=someone@else.com')).status).toBe(404);
    expect((await api(key).get('/orders?email=not-an-email')).status).toBe(400);
  });

  it("keeps stores apart, and a new or revoked key stops the old one", async () => {
    const a = await storeWithKey();
    const b = await storeWithKey();
    await api(a.key).post('/orders', order([{ sku: 'WALK-1', quantity: 1 }]));
    expect((await api(b.key).get('/orders?email=asha@example.com')).body.items).toEqual([]);

    const rotated = await a.agent.post(`/stores/${a.storeId}/integrations/store-api`).set('Origin', ORIGIN);
    expect((await api(a.key).get('/store')).status).toBe(401);
    expect((await api(rotated.body.key).get('/store')).status).toBe(200);
    expect((await a.agent.delete(`/stores/${a.storeId}/integrations/store-api`).set('Origin', ORIGIN)).status).toBe(204);
    expect((await api(rotated.body.key).get('/store')).status).toBe(401);
    expect((await a.agent.get(`/stores/${a.storeId}/integrations/store-api`)).body).toEqual({ enabled: false });
  });
});
