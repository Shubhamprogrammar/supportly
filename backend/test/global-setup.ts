import { createDatabase, runMigrations } from '../src/db/database.js';

/**
 * Migrates the test database once, before any spec file runs. The spec files run in
 * parallel; migrating from each of them races on `CREATE SCHEMA "drizzle"`.
 */
export default async function setup(): Promise<void> {
  const database = createDatabase(process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/support_test');
  try {
    await runMigrations(database.db);
  } finally {
    await database.close();
  }
}
