import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { isPrivateAddress, OutboundError, signedRequest, signRequest } from './signed-http.js';

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

/** A local server answering with `handler`; returns its base URL. */
async function serve(handler: (req: IncomingMessage, body: string) => { status: number; body?: unknown; headers?: Record<string, string> } | null) {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const answer = handler(req, body);
      if (!answer) return; // never answer (timeout test)
      res.writeHead(answer.status, { 'Content-Type': 'application/json', ...answer.headers });
      res.end(answer.body === undefined ? '' : JSON.stringify(answer.body));
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const local = { secret: 'whsec_test', allowPrivate: true, requireHttps: false } as const;

describe('isPrivateAddress', () => {
  it('refuses internal ranges and accepts public ones', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.65', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', 'localhost']) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) expect(isPrivateAddress(ip), ip).toBe(false);
  });
});

describe('signedRequest', () => {
  it('signs timestamp, method, path with query and body as documented', async () => {
    let seen: { headers: IncomingMessage['headers']; url?: string; body: string } | undefined;
    const base = await serve((req, body) => {
      seen = { headers: req.headers, url: req.url, body };
      return { status: 200, body: { ok: true } };
    });
    const result = await signedRequest({ ...local, method: 'POST', url: `${base}/orders/1041/cancel?x=1`, body: { email: 'a@x.com', reason: 'r' } });
    expect(result).toEqual({ status: 200, data: { ok: true } });
    const ts = Number(seen!.headers['supportly-timestamp']);
    expect(Math.abs(Date.now() / 1000 - ts)).toBeLessThan(5);
    const expected = createHmac('sha256', 'whsec_test').update(`${ts}.POST./orders/1041/cancel?x=1.${seen!.body}`).digest('hex');
    expect(seen!.headers['supportly-signature']).toBe(`v1=${expected}`);
    expect(signRequest('whsec_test', ts, 'POST', '/orders/1041/cancel?x=1', seen!.body)).toBe(`v1=${expected}`);
  });

  it('refuses private addresses unless allowed, and plain http when https is required', async () => {
    const base = await serve(() => ({ status: 200, body: {} }));
    await expect(signedRequest({ ...local, allowPrivate: false, method: 'GET', url: `${base}/orders` })).rejects.toThrow(/Private and internal/);
    await expect(signedRequest({ ...local, allowPrivate: false, method: 'GET', url: base.replace('127.0.0.1', 'localhost') + '/orders' })).rejects.toThrow(
      /private or internal/,
    );
    await expect(signedRequest({ ...local, requireHttps: true, method: 'GET', url: `${base}/orders` })).rejects.toThrow(/https/);
    await expect(signedRequest({ ...local, method: 'GET', url: 'ftp://example.com/x' })).rejects.toThrow(/https/);
  });

  it("doesn't follow redirects, and reports the store's error message", async () => {
    const redirect = await serve(() => ({ status: 302, headers: { Location: 'http://169.254.169.254/' } }));
    await expect(signedRequest({ ...local, method: 'GET', url: `${redirect}/orders` })).rejects.toThrow(/Redirects/);
    const refusing = await serve(() => ({ status: 409, body: { error: { message: 'Already shipped.' } } }));
    const error = await signedRequest({ ...local, method: 'POST', url: `${refusing}/x`, body: {} }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OutboundError);
    expect(error).toMatchObject({ status: 409, storeMessage: 'Already shipped.' });
  });

  it('gives up on a store that never answers', async () => {
    const silent = await serve(() => null);
    await expect(signedRequest({ ...local, method: 'GET', url: `${silent}/orders` })).rejects.toThrow(/5 seconds/);
  }, 10_000);
});
