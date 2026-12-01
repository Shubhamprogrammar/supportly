import type { Database } from '../db/database.js';
import { auditLogs } from '../db/schema.js';
import { createLogger } from '../http/logger.js';

export interface AuditEntry {
  storeId: string | null;
  actorType: 'user' | 'ai' | 'agent' | 'customer' | 'system';
  actorId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  details?: Record<string, unknown>;
}

/** Who did what: every action the AI takes, and sensitive staff actions. Never throws. */
export function createAuditService(db: Database) {
  const logger = createLogger('Audit');

  async function record(entry: AuditEntry): Promise<void> {
    try {
      await db.insert(auditLogs).values({ ...entry, actorId: entry.actorId ?? null });
    } catch (error) {
      logger.warn(`audit write failed for ${entry.action}: ${(error as Error).message}`);
    }
  }

  return { record };
}

export type AuditService = ReturnType<typeof createAuditService>;

