import { createHash, randomBytes } from 'node:crypto';
import { and, eq, lt } from 'drizzle-orm';
import type { Request, Response } from 'express';
import type { Database } from '../db/database.js';
import { authSessions } from '../db/schema.js';
import { createLogger } from '../http/logger.js';

/**
 * Dashboard sign-in sessions: an opaque 256-bit token in an HttpOnly cookie, stored in
 * Postgres by its SHA-256 (a database leak doesn't hand out live sessions).
 * - absolute expiry (30 days) plus an idle timeout (7 days), activity recorded at most once a minute
 * - the cookie is ignored on state-changing requests from another origin (CSRF defence on top of SameSite=Lax)
 *
 * Same cookie name, token format and table as the earlier NestJS backend: existing sign-ins stay valid.
 */
export interface SessionRecord {
  id: string;
  userId: string;
  createdAt: Date;
  expiresAt: Date;
  lastActiveAt: Date;
}

const ABSOLUTE_TTL = 30 * 24 * 3600_000;
const IDLE_TTL = 7 * 24 * 3600_000;
const TOUCH_INTERVAL = 60_000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const sha256 = (value: string) => createHash('sha256').update(value).digest('base64url');

function readCookie(header: string | undefined, name: string): string | undefined {
  for (const pair of header?.split(';') ?? []) {
    const eq = pair.indexOf('=');
    if (eq === -1 || pair.slice(0, eq).trim() !== name) continue;
    let value = pair.slice(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return undefined;
}

export interface SessionOptions {
  /** Secure cookie (production). Also switches the name to `__Host-sid`. */
  secure: boolean;
  /** Origins allowed to make cookie-authenticated writes besides the API's own (the dashboard). */
  trustedOrigins: string[];
}

export function createSessionService(db: Database, options: SessionOptions) {
  const logger = createLogger('Sessions');
  const cookieName = options.secure ? '__Host-sid' : 'sid';
  const trusted = new Set(options.trustedOrigins.map((o) => new URL(o).origin));

  /** Starts a session for `userId` and sets the cookie. Replaces the browser's previous session. */
  async function signIn(req: Request, res: Response, userId: string): Promise<SessionRecord> {
    const previous = tokenFrom(req);
    if (previous) await db.delete(authSessions).where(eq(authSessions.id, sha256(previous)));
    await db.delete(authSessions).where(lt(authSessions.expiresAt, new Date())); // stay bounded
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    const record: SessionRecord = {
      id: sha256(token),
      userId,
      createdAt: new Date(now),
      expiresAt: new Date(now + ABSOLUTE_TTL),
      lastActiveAt: new Date(now),
    };
    await db.insert(authSessions).values(record);
    res.append('Set-Cookie', cookie(token, ABSOLUTE_TTL / 1000));
    return record;
  }

  /** Ends the request's session (if any) and clears the cookie. */
  async function signOut(req: Request, res: Response): Promise<void> {
    if (req.session) await db.delete(authSessions).where(eq(authSessions.id, req.session.id));
    res.append('Set-Cookie', cookie('', 0));
  }

  /** The live session the request's cookie points to, sliding its idle timeout. */
  async function validate(req: Request): Promise<SessionRecord | null> {
    const token = tokenFrom(req);
    if (!token) return null;
    const [row] = await db.select().from(authSessions).where(eq(authSessions.id, sha256(token)));
    if (!row) return null;
    const now = Date.now();
    if (row.expiresAt.getTime() <= now) {
      await discard(row.id);
      return null;
    }
    if (now >= row.lastActiveAt.getTime() + IDLE_TTL) return null;
    if (now - row.lastActiveAt.getTime() >= TOUCH_INTERVAL) {
      const lastActiveAt = new Date(now);
      await db
        .update(authSessions)
        .set({ lastActiveAt })
        .where(and(eq(authSessions.id, row.id), lt(authSessions.lastActiveAt, lastActiveAt)))
        .catch((error: Error) => logger.warn(`session touch failed: ${error.message}`));
    }
    return { id: row.id, userId: row.userId, createdAt: row.createdAt, expiresAt: row.expiresAt, lastActiveAt: row.lastActiveAt };
  }

  async function discard(id: string): Promise<void> {
    await db.delete(authSessions).where(eq(authSessions.id, id));
  }

  function tokenFrom(req: Request): string | undefined {
    if (isCrossOriginWrite(req)) return undefined;
    const token = readCookie(req.headers.cookie, cookieName);
    return token && TOKEN_PATTERN.test(token) ? token : undefined;
  }

  /** A state-changing request (or WebSocket upgrade) from an origin that isn't ours or trusted. */
  function isCrossOriginWrite(req: Request): boolean {
    const upgrade = req.headers.upgrade?.toLowerCase() === 'websocket';
    if (SAFE_METHODS.has(req.method) && !upgrade) return false;
    const origin = req.headers.origin;
    const site = req.headers['sec-fetch-site'];
    if (typeof site === 'string') {
      if (site === 'same-origin' || site === 'none') return false;
      return !(origin !== undefined && trusted.has(origin));
    }
    if (origin === undefined) return false;
    try {
      const url = new URL(origin);
      if (url.host && url.host === req.headers.host?.toLowerCase()) return false;
    } catch {
      // `null` (sandboxed frames) and non-URLs never match
    }
    return !trusted.has(origin);
  }

  function cookie(value: string, maxAgeSeconds: number): string {
    const parts = [`${cookieName}=${encodeURIComponent(value)}`, `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`, 'Path=/', 'HttpOnly'];
    if (options.secure) parts.push('Secure');
    parts.push('SameSite=Lax');
    return parts.join('; ');
  }

  return { signIn, signOut, validate, discard };
}

export type SessionService = ReturnType<typeof createSessionService>;

