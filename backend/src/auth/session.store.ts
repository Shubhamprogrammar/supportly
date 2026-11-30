import { Injectable } from '@nestjs/common';
import { AuthenticationStorage, type SessionRecord, type SessionStore } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, lt } from 'drizzle-orm';
import type { Database } from '../db/database.js';
import { authSessions } from '../db/schema.js';

type Row = typeof authSessions.$inferSelect;

function toRecord(row: Row): SessionRecord {
  const record: SessionRecord = {
    id: row.id,
    userId: row.userId,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    lastActiveAt: row.lastActiveAt,
  };
  if (row.mfa) record.mfa = row.mfa as SessionRecord['mfa'];
  if (row.metadata) record.metadata = row.metadata;
  return record;
}

/** Dashboard sessions in PostgreSQL, so sign-ins survive restarts and work across instances. */
@Injectable()
export class PostgresSessionStore implements SessionStore {
  constructor(@InjectDrizzle() private readonly db: Database, storage: AuthenticationStorage) {
    storage.registerSource({ sessions: this });
  }

  async getSession(id: string) {
    const [row] = await this.db.select().from(authSessions).where(eq(authSessions.id, id));
    return row ? toRecord(row) : undefined;
  }

  async createSession(record: SessionRecord) {
    await this.db.delete(authSessions).where(lt(authSessions.expiresAt, new Date())); // stay bounded
    await this.db.insert(authSessions).values({
      id: record.id,
      userId: record.userId,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      lastActiveAt: record.lastActiveAt,
      mfa: record.mfa ?? null,
      metadata: record.metadata ?? null,
    });
  }

  async touchSession(id: string, lastActiveAt: Date) {
    await this.db
      .update(authSessions)
      .set({ lastActiveAt })
      .where(and(eq(authSessions.id, id), lt(authSessions.lastActiveAt, lastActiveAt)));
  }

  async deleteSession(id: string) {
    const deleted = await this.db.delete(authSessions).where(eq(authSessions.id, id)).returning({ id: authSessions.id });
    return deleted.length > 0;
  }

  async listUserSessions(userId: string) {
    const rows = await this.db.select().from(authSessions).where(eq(authSessions.userId, userId));
    return rows.map(toRecord);
  }

  async deleteUserSessions(userId: string) {
    await this.db.delete(authSessions).where(eq(authSessions.userId, userId));
  }
}
