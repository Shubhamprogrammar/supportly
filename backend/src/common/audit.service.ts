import { Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { Database } from '../db/database.js';
import { auditLogs } from '../db/schema.js';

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
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(@InjectDrizzle() private readonly db: Database) {}

  async record(entry: AuditEntry): Promise<void> {
    try {
      await this.db.insert(auditLogs).values({ ...entry, actorId: entry.actorId ?? null });
    } catch (error) {
      this.logger.warn(`audit write failed for ${entry.action}: ${(error as Error).message}`);
    }
  }
}
