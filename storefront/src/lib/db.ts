import "server-only";
import { Pool, type QueryResultRow } from "pg";
import { config } from "./config";

/**
 * The storefront's own database. It holds only shopper accounts: products and orders live in
 * Supportly (Store API). The tables are created on first use, so there is no migration step.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS shoppers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- One-time links sent by email. Only a SHA-256 of the token is stored.
-- 'sign_up': a pending account (name + password hash), created once the email is confirmed.
-- 'reset_password': lets the owner of an existing account set a new password.
CREATE TABLE IF NOT EXISTS shopper_tokens (
  token_hash text PRIMARY KEY,
  purpose text NOT NULL CHECK (purpose IN ('sign_up', 'reset_password')),
  email text NOT NULL,
  name text,
  password_hash text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shopper_tokens_email_idx ON shopper_tokens (email, purpose);
`;

const globalForDb = globalThis as unknown as { storefrontPool?: Pool; storefrontSchema?: Promise<void> };

function pool(): Pool {
  if (!config.databaseUrl) throw new Error("DATABASE_URL must be set (storefront/.env.local) for shopper accounts.");
  globalForDb.storefrontPool ??= new Pool({ connectionString: config.databaseUrl, max: 5 });
  return globalForDb.storefrontPool;
}

function ready(): Promise<void> {
  globalForDb.storefrontSchema ??= pool()
    .query(SCHEMA)
    .then(() => undefined)
    .catch((error: unknown) => {
      globalForDb.storefrontSchema = undefined; // try again on the next request
      throw error;
    });
  return globalForDb.storefrontSchema;
}

export async function query<T extends QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  await ready();
  return (await pool().query<T>(text, params)).rows;
}
