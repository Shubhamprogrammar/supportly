import { and, desc, eq, type SQL, sql } from 'drizzle-orm';
import type { AiClient } from '../ai/ai-client.service.js';
import type { StaffUser } from '../auth/auth.types.js';
import type { Database } from '../db/database.js';
import { type Conversation, conversations, type Customer, customers, type Store } from '../db/schema.js';
import { NotFoundError } from '../http/errors.js';
import type { ConversationsService } from './conversations.service.js';
import type { TicketsService } from './tickets.service.js';

export interface InboxFilter {
  status: 'ai' | 'waiting_human' | 'human' | 'closed' | 'needs_human' | 'all';
  mine?: boolean;
  includeTest?: boolean;
  q?: string;
}

const PLAYGROUND_EMAIL = 'test@example.com';

/** What the support team's inbox reads: the conversation list and detail, AI drafts and summaries. */
export function createInboxService(db: Database, conversationsService: ConversationsService, tickets: TicketsService, ai: AiClient) {
  /** Up to 200 conversations, those needing a person first, then the most recent. */
  async function list(store: Store, user: StaffUser, filter: InboxFilter) {
    const conditions: (SQL | undefined)[] = [eq(conversations.storeId, store.id)];
    if (filter.status === 'needs_human') conditions.push(sql`${conversations.status} in ('waiting_human', 'human')`);
    else if (filter.status !== 'all') conditions.push(eq(conversations.status, filter.status));
    if (filter.mine) conditions.push(eq(conversations.assignedAgentId, user.id));
    if (!filter.includeTest) conditions.push(eq(conversations.isTest, false));
    if (filter.q) conditions.push(sql`(${conversations.subject} ilike ${`%${filter.q}%`} or ${customers.email} ilike ${`%${filter.q}%`})`);
    return db
      .select({ conversation: conversations, customer: customers })
      .from(conversations)
      .innerJoin(customers, eq(customers.id, conversations.customerId))
      .where(and(...conditions))
      .orderBy(
        sql`case ${conversations.status} when 'waiting_human' then 0 when 'human' then 1 else 2 end`,
        desc(conversations.lastMessageAt),
      )
      .limit(200);
  }

  /** One conversation with its shopper, ticket and messages. */
  async function detail(store: Store, conversationId: string) {
    const conversation = await conversationsService.get(store.id, conversationId);
    const [customer, ticket, messages] = await Promise.all([
      customerOf(conversation),
      tickets.forConversation(conversationId),
      conversationsService.messages(conversationId),
    ]);
    return { conversation, customer, ticket, messages };
  }

  /** An AI draft reply for the agent to edit. */
  async function suggestReply(store: Store, conversationId: string, note?: string) {
    const conversation = await conversationsService.get(store.id, conversationId);
    return ai.suggestReply(conversationsService.shopper(store, await customerOf(conversation)), conversationId, note);
  }

  /** A fresh AI summary of the conversation, saved on it. */
  async function refreshSummary(store: Store, conversationId: string) {
    const conversation = await conversationsService.get(store.id, conversationId);
    const summary = await ai.summary(conversationsService.shopper(store, await customerOf(conversation)), conversationId);
    await db
      .update(conversations)
      .set({ aiSummary: summary as never })
      .where(eq(conversations.id, conversationId));
    return summary;
  }

  /** The verified test shopper a staff member chats as in the dashboard's "Test your assistant" panel. */
  async function playgroundCustomer(store: Store, user: StaffUser): Promise<Customer> {
    const externalId = `playground:${user.id}`;
    const [existing] = await db
      .select()
      .from(customers)
      .where(and(eq(customers.storeId, store.id), eq(customers.externalId, externalId)));
    if (existing) return existing;
    const [created] = await db
      .insert(customers)
      .values({
        storeId: store.id,
        externalId,
        name: `${user.name} (test)`,
        email: PLAYGROUND_EMAIL,
        emailVerifiedAt: new Date(),
      })
      .returning();
    return created;
  }

  async function customerOf(conversation: Conversation): Promise<Customer> {
    const [customer] = await db.select().from(customers).where(eq(customers.id, conversation.customerId));
    if (!customer) throw new NotFoundError('Customer not found.');
    return customer;
  }
  return { list, detail, suggestReply, refreshSummary, playgroundCustomer };
}

export type InboxService = ReturnType<typeof createInboxService>;
