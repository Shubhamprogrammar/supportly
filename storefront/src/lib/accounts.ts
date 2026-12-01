import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { config } from "./config";
import { query } from "./db";
import { siteOrigin } from "./http";
import { sendMail } from "./mail";
import { dummyHash, hashPassword, verifyPassword } from "./password";
import type { Shopper } from "./session";

/**
 * Shopper accounts: email + password, kept in the storefront's own database.
 *
 * - Sign up sends a confirmation link. The account is created only when it's opened, so
 *   nobody can claim an email (and the orders placed with it) they don't receive.
 * - Forgot password sends a reset link to an existing account.
 * - Answers never reveal whether an email has an account.
 */

export const emailField = z.email("Enter a valid email").max(320).transform((v) => v.trim().toLowerCase());
export const passwordField = z.string().min(8, "Use at least 8 characters").max(128, "Use at most 128 characters");
export const nameField = z.string().trim().min(2, "Enter your name").max(100);
export const tokenField = z.string().regex(/^[\w-]{43}$/);

const SIGN_UP_TTL_HOURS = 24;
const RESET_TTL_MINUTES = 60;

const sha256 = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url"); // 43 characters

/** Links in emails: SITE_URL, or the request's own origin in development (Host can be spoofed). */
function linkBase(request: Request): string {
  if (config.siteUrl) return config.siteUrl;
  if (process.env.NODE_ENV === "production") throw new Error("SITE_URL must be set so email links point at this site.");
  return siteOrigin(request);
}

interface ShopperRow {
  email: string;
  name: string;
  password_hash: string;
}

async function findShopper(email: string): Promise<ShopperRow | null> {
  const [row] = await query<ShopperRow>("SELECT email, name, password_hash FROM shoppers WHERE email = $1", [email]);
  return row ?? null;
}

/** Email + password → the shopper, or null. Takes the same time whether or not the email exists. */
export async function authenticate(email: string, password: string): Promise<Shopper | null> {
  const row = await findShopper(email);
  const ok = await verifyPassword(password, row?.password_hash ?? (await dummyHash()));
  return row && ok ? { email: row.email, name: row.name } : null;
}

/** Starts a sign-up: emails a confirmation link (or, for a taken email, a note to its owner). */
export async function startSignUp(request: Request, input: { email: string; name: string; password: string }): Promise<void> {
  const base = linkBase(request);
  await query("DELETE FROM shopper_tokens WHERE expires_at < now()");
  if (await findShopper(input.email)) {
    await sendMail(
      input.email,
      "You already have an account",
      `Someone (hopefully you) tried to create an account with this email, but you already have one.\n\n` +
        `Sign in: ${base}/account\nForgot your password? ${base}/account/forgot-password\n\n` +
        `If this wasn't you, you can ignore this email.`,
    );
    return;
  }
  const token = newToken();
  // One pending sign-up per email: a new one replaces the last.
  await query("DELETE FROM shopper_tokens WHERE email = $1 AND purpose = 'sign_up'", [input.email]);
  await query(
    `INSERT INTO shopper_tokens (token_hash, purpose, email, name, password_hash, expires_at)
     VALUES ($1, 'sign_up', $2, $3, $4, now() + make_interval(hours => $5))`,
    [sha256(token), input.email, input.name, await hashPassword(input.password), SIGN_UP_TTL_HOURS],
  );
  await sendMail(
    input.email,
    "Confirm your email",
    `Hi ${input.name},\n\nConfirm your email to finish creating your account:\n${base}/account/verify?token=${token}\n\n` +
      `The link works for ${SIGN_UP_TTL_HOURS} hours. If you didn't sign up, ignore this email: no account is created.`,
  );
}

export type ConfirmResult = { ok: true; shopper: Shopper } | { ok: false; reason: "invalid" | "exists" };

/** Opens a sign-up link: creates the account. Each link works once. */
export async function confirmSignUp(token: string): Promise<ConfirmResult> {
  const [pending] = await query<{ email: string; name: string; password_hash: string }>(
    "DELETE FROM shopper_tokens WHERE token_hash = $1 AND purpose = 'sign_up' AND expires_at > now() RETURNING email, name, password_hash",
    [sha256(token)],
  );
  if (!pending) return { ok: false, reason: "invalid" };
  const [created] = await query<{ email: string; name: string }>(
    "INSERT INTO shoppers (email, name, password_hash) VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING RETURNING email, name",
    [pending.email, pending.name, pending.password_hash],
  );
  return created ? { ok: true, shopper: created } : { ok: false, reason: "exists" };
}

/** Emails a reset link when the account exists; does nothing (silently) otherwise. */
export async function startPasswordReset(request: Request, email: string): Promise<void> {
  const base = linkBase(request);
  await query("DELETE FROM shopper_tokens WHERE expires_at < now()");
  const shopper = await findShopper(email);
  if (!shopper) return;
  const token = newToken();
  await query("DELETE FROM shopper_tokens WHERE email = $1 AND purpose = 'reset_password'", [email]);
  await query(
    `INSERT INTO shopper_tokens (token_hash, purpose, email, expires_at)
     VALUES ($1, 'reset_password', $2, now() + make_interval(mins => $3))`,
    [sha256(token), email, RESET_TTL_MINUTES],
  );
  await sendMail(
    email,
    "Reset your password",
    `Hi ${shopper.name},\n\nSet a new password here:\n${base}/account/reset-password?token=${token}\n\n` +
      `The link works for ${RESET_TTL_MINUTES} minutes. If you didn't ask for this, ignore this email: your password stays the same.`,
  );
}

/** Whether a reset link is still good (to show the form or an "expired" message). */
export async function resetTokenValid(token: string): Promise<boolean> {
  const rows = await query("SELECT 1 FROM shopper_tokens WHERE token_hash = $1 AND purpose = 'reset_password' AND expires_at > now()", [sha256(token)]);
  return rows.length > 0;
}

/** Uses a reset link: sets the new password. Each link works once. */
export async function resetPassword(token: string, password: string): Promise<Shopper | null> {
  const [used] = await query<{ email: string }>(
    "DELETE FROM shopper_tokens WHERE token_hash = $1 AND purpose = 'reset_password' AND expires_at > now() RETURNING email",
    [sha256(token)],
  );
  if (!used) return null;
  const [updated] = await query<{ email: string; name: string }>(
    "UPDATE shoppers SET password_hash = $2, updated_at = now() WHERE email = $1 RETURNING email, name",
    [used.email, await hashPassword(password)],
  );
  await query("DELETE FROM shopper_tokens WHERE email = $1 AND purpose = 'reset_password'", [used.email]);
  return updated ?? null;
}
