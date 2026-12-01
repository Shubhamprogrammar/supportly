import { and, eq } from 'drizzle-orm';
import type { Database } from '../db/database.js';
import { cannedReplies, type Store } from '../db/schema.js';

/** Saved replies agents insert in the inbox, per store. */
export function createCannedRepliesService(db: Database) {
  function list(store: Store) {
    return db.select().from(cannedReplies).where(eq(cannedReplies.storeId, store.id)).orderBy(cannedReplies.title);
  }

  async function create(store: Store, input: { title: string; body: string }) {
    const [row] = await db
      .insert(cannedReplies)
      .values({ storeId: store.id, ...input })
      .returning();
    return row;
  }

  /** Deleting one that doesn't exist (or belongs to another store) is not an error. */
  async function remove(store: Store, id: string): Promise<void> {
    await db.delete(cannedReplies).where(and(eq(cannedReplies.id, id), eq(cannedReplies.storeId, store.id)));
  }
  return { list, create, remove };
}

export type CannedRepliesService = ReturnType<typeof createCannedRepliesService>;
