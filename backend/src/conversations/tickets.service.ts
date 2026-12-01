import { and, asc, desc, eq, inArray, max, sql, type SQL } from 'drizzle-orm';
import { type Database, isUniqueViolation } from '../db/database.js';
import {
  customers,
  type HandoffSummary,
  type Store,
  type Ticket,
  ticketNotes,
  type TicketPriority,
  tickets,
  type TicketStatus,
  users,
} from '../db/schema.js';
import { InboxGateway } from '../realtime/realtime.gateway.js';
import { NotFoundError } from '../http/errors.js';

export function ticketView(
  t: Ticket,
  extra: {
    customerEmail?: string | null;
    customerName?: string | null;
    assigneeName?: string | null;
  } = {},
) {
  return {
    id: t.id,
    number: t.number,
    conversationId: t.conversationId,
    customerId: t.customerId,
    subject: t.subject,
    reason: t.reason,
    priority: t.priority,
    status: t.status,
    assigneeId: t.assigneeId,
    tags: t.tags,
    aiSummary: t.aiSummary,
    requestedBy: t.requestedBy,
    solvedAt: t.solvedAt,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    ...extra,
  };
}

export function createTicketsService(db: Database, inbox: InboxGateway) {
  /** Ticket numbers count up per store (#1, #2...). Concurrent creates retry on the unique index. */
  async function create(
    store: Store,
    input: {
      conversationId: string | null;
      customerId: string | null;
      subject: string;
      reason?: string | null;
      priority: TicketPriority;
      requestedBy: Ticket['requestedBy'];
      aiSummary?: HandoffSummary | null;
    },
  ): Promise<Ticket> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const [{ last }] = await db
        .select({ last: max(tickets.number) })
        .from(tickets)
        .where(eq(tickets.storeId, store.id));
      try {
        const [ticket] = await db
          .insert(tickets)
          .values({
            storeId: store.id,
            number: (last ?? 0) + 1,
            conversationId: input.conversationId,
            customerId: input.customerId,
            subject: input.subject.slice(0, 200),
            reason: input.reason ?? null,
            priority: input.priority,
            requestedBy: input.requestedBy,
            aiSummary: input.aiSummary ?? null,
          })
          .returning();
        inbox.toStore(store.id, 'ticket.created', ticketView(ticket));
        return ticket;
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }
    throw new Error('could not allocate a ticket number');
  }

  async function list(
    store: Store,
    filters: {
      status?: TicketStatus;
      assigneeId?: string;
      priority?: TicketPriority;
    },
  ) {
    const conditions: SQL[] = [eq(tickets.storeId, store.id)];
    if (filters.status) conditions.push(eq(tickets.status, filters.status));
    if (filters.assigneeId) conditions.push(eq(tickets.assigneeId, filters.assigneeId));
    if (filters.priority) conditions.push(eq(tickets.priority, filters.priority));
    const rows = await db
      .select({
        ticket: tickets,
        customerEmail: customers.email,
        customerName: customers.name,
        assigneeName: users.name,
      })
      .from(tickets)
      .leftJoin(customers, eq(customers.id, tickets.customerId))
      .leftJoin(users, eq(users.id, tickets.assigneeId))
      .where(and(...conditions))
      .orderBy(
        sql`case ${tickets.priority} when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end`,
        desc(tickets.createdAt),
      )
      .limit(300);
    return rows.map((r) => ticketView(r.ticket, r));
  }

  async function get(store: Store, id: string) {
    const [row] = await db
      .select({
        ticket: tickets,
        customerEmail: customers.email,
        customerName: customers.name,
        assigneeName: users.name,
      })
      .from(tickets)
      .leftJoin(customers, eq(customers.id, tickets.customerId))
      .leftJoin(users, eq(users.id, tickets.assigneeId))
      .where(and(eq(tickets.id, id), eq(tickets.storeId, store.id)));
    if (!row) throw new NotFoundError('Ticket not found.');
    const notes = await db
      .select({
        id: ticketNotes.id,
        body: ticketNotes.body,
        createdAt: ticketNotes.createdAt,
        authorName: users.name,
      })
      .from(ticketNotes)
      .leftJoin(users, eq(users.id, ticketNotes.authorId))
      .where(eq(ticketNotes.ticketId, id))
      .orderBy(asc(ticketNotes.createdAt));
    return { ...ticketView(row.ticket, row), notes };
  }

  async function update(
    store: Store,
    id: string,
    input: {
      status?: TicketStatus;
      priority?: TicketPriority;
      assigneeId?: string | null;
      tags?: string[];
      subject?: string;
    },
  ) {
    const changes: Record<string, unknown> = { ...input };
    if (input.status === 'solved' || input.status === 'closed') changes.solvedAt = new Date();
    if (input.status === 'open' || input.status === 'pending') changes.solvedAt = null;
    const [ticket] = await db
      .update(tickets)
      .set(changes)
      .where(and(eq(tickets.id, id), eq(tickets.storeId, store.id)))
      .returning();
    if (!ticket) throw new NotFoundError('Ticket not found.');
    inbox.toStore(store.id, 'ticket.updated', ticketView(ticket));
    return ticketView(ticket);
  }

  async function addNote(store: Store, id: string, authorId: string, body: string) {
    const [ticket] = await db
      .select({ id: tickets.id })
      .from(tickets)
      .where(and(eq(tickets.id, id), eq(tickets.storeId, store.id)));
    if (!ticket) throw new NotFoundError('Ticket not found.');
    const [note] = await db.insert(ticketNotes).values({ ticketId: id, authorId, body }).returning();
    return note;
  }

  async function forConversation(conversationId: string) {
    const [ticket] = await db
      .select()
      .from(tickets)
      .where(eq(tickets.conversationId, conversationId))
      .orderBy(desc(tickets.createdAt))
      .limit(1);
    return ticket ?? null;
  }

  async function assignForConversation(conversationId: string, assigneeId: string) {
    await db
      .update(tickets)
      .set({ assigneeId })
      .where(and(eq(tickets.conversationId, conversationId), inArray(tickets.status, ['open', 'pending'])));
  }

  async function solveForConversation(conversationId: string) {
    await db
      .update(tickets)
      .set({ status: 'solved', solvedAt: new Date() })
      .where(and(eq(tickets.conversationId, conversationId), inArray(tickets.status, ['open', 'pending'])));
  }
  return {
    create,
    list,
    get,
    update,
    addNote,
    forConversation,
    assignForConversation,
    solveForConversation,
  };
}

export type TicketsService = ReturnType<typeof createTicketsService>;
