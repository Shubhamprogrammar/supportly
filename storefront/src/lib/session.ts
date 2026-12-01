import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { config } from "./config";

/**
 * The shopper's session: no passwords and no database. A cookie holds their email and
 * name, signed with SESSION_SECRET (HMAC-SHA256), so it can't be forged or edited.
 * Placing an order signs you in; so does email + one of your order numbers.
 */
export interface Shopper {
  email: string;
  name: string;
}

export const SESSION_COOKIE = "sf_session";
/** Set at sign-out, until the next sign-in: tells the chat widget to forget the signed-in chat. */
export const RESET_COOKIE = "sf_widget_reset";
const MAX_AGE = 30 * 24 * 3600;

function secret(): string {
  if (config.sessionSecret.length < 32) throw new Error("SESSION_SECRET must be set to 32+ characters (storefront/.env.local).");
  return config.sessionSecret;
}

const sign = (payload: string) => createHmac("sha256", secret()).update(payload).digest("base64url");

export function encodeSession(shopper: Shopper): string {
  const payload = Buffer.from(JSON.stringify({ ...shopper, exp: Date.now() + MAX_AGE * 1000 })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function decodeSession(value: string | undefined): Shopper | null {
  if (!value) return null;
  const [payload, signature] = value.split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Shopper & { exp: number };
    if (typeof data.email !== "string" || typeof data.exp !== "number" || data.exp < Date.now()) return null;
    return { email: data.email, name: typeof data.name === "string" ? data.name : "" };
  } catch {
    return null;
  }
}

/** The signed-in shopper, in server components and route handlers. */
export async function currentShopper(): Promise<Shopper | null> {
  return decodeSession((await cookies()).get(SESSION_COOKIE)?.value);
}

const cookieBase = { httpOnly: true, sameSite: "lax" as const, path: "/", secure: process.env.NODE_ENV === "production" };

export function signIn(response: NextResponse, shopper: Shopper): void {
  response.cookies.set(SESSION_COOKIE, encodeSession({ email: shopper.email.toLowerCase(), name: shopper.name }), { ...cookieBase, maxAge: MAX_AGE });
  response.cookies.delete(RESET_COOKIE);
}

export function signOut(response: NextResponse): void {
  response.cookies.delete(SESSION_COOKIE);
  // A new value each time, so a widget that remembers the last reset it saw resets once per sign-out.
  response.cookies.set(RESET_COOKIE, Date.now().toString(36), { ...cookieBase, maxAge: MAX_AGE });
}
