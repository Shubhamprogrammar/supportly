import { join } from 'node:path';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

/** The app's database handle, passed to every service that needs it. */
export type Database = NodePgDatabase;

/** Connects to PostgreSQL (a pool of 10). */
export function createDatabase(url: string): { db: Database; close: () => Promise<void> } {
  const db = drizzle({ connection: { connectionString: url, max: 10 } });
  return { db, close: () => db.$client.end() };
}

/**
 * Applies the migrations in `backend/drizzle`. Runs at startup unless MIGRATE_ON_START=false;
 * with several instances, run `npm run db:migrate` as a release step instead.
 */
export async function runMigrations(db: Database): Promise<void> {
  await migrate(db, { migrationsFolder: join(import.meta.dirname, '..', '..', 'drizzle') });
}

/** PostgreSQL unique violation (walks Drizzle's wrapped errors). */
export function isUniqueViolation(error: unknown): boolean {
  for (let e: unknown = error; e; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: string }).code === '23505') return true;
  }
  return false;
}
