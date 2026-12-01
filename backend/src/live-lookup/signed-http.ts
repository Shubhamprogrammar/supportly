import { createHmac } from 'node:crypto';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

/**
 * Outgoing, signed requests to a store's own API (live order lookup, docs/live-lookup.md).
 *
 * The address is typed in by a store admin, so in production the request may only reach public
 * addresses: the check runs on the IP actually connected to (inside the socket's DNS lookup),
 * which also covers names that resolve to internal addresses. No redirects, a 5 s timeout and a
 * 1 MB answer limit.
 */
const TIMEOUT_MS = 5_000;
const MAX_BYTES = 1024 * 1024;

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
] as const) blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) blocked.addSubnet(net, prefix, 'ipv6');

/** Whether an IP is private, loopback, link-local or otherwise not on the public internet. */
export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address); // IPv4-mapped IPv6
  if (mapped) return isPrivateAddress(mapped[1]);
  const family = isIP(address);
  if (family === 4) return blocked.check(address, 'ipv4');
  if (family === 6) return blocked.check(address, 'ipv6');
  return true; // not an IP at all: refuse
}

export class OutboundError extends Error {
  constructor(
    message: string,
    /** The store's HTTP status, when it answered. */
    readonly status: number | null = null,
    /** `error.message` from the store's JSON error body, if any. */
    readonly storeMessage: string | null = null,
  ) {
    super(message);
  }
}

/** `v1=` HMAC-SHA256 over `<timestamp>.<METHOD>.<path with query>.<body>` (docs/live-lookup.md). */
export function signRequest(secret: string, timestamp: number, method: string, target: string, body: string): string {
  return `v1=${createHmac('sha256', secret).update(`${timestamp}.${method}.${target}.${body}`).digest('hex')}`;
}

export interface SignedRequest {
  method: 'GET' | 'POST';
  url: string;
  body?: unknown;
  secret: string;
  /** Allow private and loopback addresses (development, or a store API on a private network). */
  allowPrivate: boolean;
  /** Only https (production). */
  requireHttps: boolean;
}

/** Sends one signed request and returns the parsed JSON answer (or throws `OutboundError`). */
export function signedRequest(req: SignedRequest): Promise<{ status: number; data: unknown }> {
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return Promise.reject(new OutboundError('The address is not a valid URL.'));
  }
  if (url.protocol !== 'https:' && (req.requireHttps || url.protocol !== 'http:')) {
    return Promise.reject(new OutboundError('Only https:// addresses are allowed.'));
  }
  if (url.username || url.password) return Promise.reject(new OutboundError('The address must not contain a user name or password.'));
  const literal = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(literal) && !req.allowPrivate && isPrivateAddress(literal)) {
    return Promise.reject(new OutboundError('Private and internal network addresses are not allowed.'));
  }

  // Resolve, refuse private answers, and connect to exactly what was checked.
  const lookup = (hostname: string, options: { all?: boolean }, callback: (...args: unknown[]) => void) => {
    dnsLookup(hostname, { all: true }, (error, addresses: LookupAddress[]) => {
      if (error) return callback(error);
      if (!req.allowPrivate && addresses.some((a) => isPrivateAddress(a.address))) {
        return callback(new OutboundError('The address resolves to a private or internal network.'));
      }
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    });
  };

  const body = req.body === undefined ? '' : JSON.stringify(req.body);
  const target = `${url.pathname}${url.search}`;
  const timestamp = Math.floor(Date.now() / 1000);
  const client = url.protocol === 'https:' ? https : http;

  return new Promise((resolve, reject) => {
    const request = client.request(
      url,
      {
        method: req.method,
        lookup: lookup as never,
        timeout: TIMEOUT_MS,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Supportly-LiveLookup/1',
          'Supportly-Timestamp': String(timestamp),
          'Supportly-Signature': signRequest(req.secret, timestamp, req.method, target, body),
          ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BYTES) {
            request.destroy(new OutboundError('The answer was larger than 1 MB.'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          const status = response.statusCode ?? 0;
          const text = Buffer.concat(chunks).toString('utf8');
          let data: unknown = null;
          try {
            data = text ? JSON.parse(text) : null;
          } catch {
            if (status >= 200 && status < 300) return reject(new OutboundError('The answer was not JSON.', status));
          }
          if (status >= 300 && status < 400) return reject(new OutboundError('Redirects are not followed.', status));
          if (status < 200 || status >= 300) {
            const message = (data as { error?: { message?: unknown } } | null)?.error?.message;
            return reject(new OutboundError(`The store answered ${status}.`, status, typeof message === 'string' ? message.slice(0, 300) : null));
          }
          resolve({ status, data });
        });
        response.on('error', reject);
      },
    );
    request.on('timeout', () => request.destroy(new OutboundError('The store did not answer within 5 seconds.')));
    request.on('error', (error) =>
      reject(error instanceof OutboundError ? error : new OutboundError(`Could not reach the store: ${error.message}`)),
    );
    request.end(body || undefined);
  });
}
