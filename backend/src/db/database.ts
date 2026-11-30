import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

/** The injected database type (`@InjectDrizzle() db: Database`). */
export type Database = NodePgDatabase;

/** PostgreSQL unique violation (walks Drizzle's wrapped errors). */
export function isUniqueViolation(error: unknown): boolean {
  for (let e: unknown = error; e; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: string }).code === '23505') return true;
  }
  return false;
}
