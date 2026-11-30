import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { AiClient } from '../ai/ai-client.service.js';
import type { StaffUser } from '../auth/auth.types.js';
import { customerView } from '../catalog/views.js';
import type { Database } from '../db/database.js';
import { cannedReplies, conversations, customers, type Store } from '../db/schema.js';
import { TokensService } from '../realtime/tokens.service.js';
import { CurrentStore, StoreAccessGuard, StoreRole } from '../stores/store-access.guard.js';
import { ConversationsService, conversationView } from './conversations.service.js';
import { TicketsService, ticketView } from './tickets.service.js';

const uuid = z.uuid();
const statusFilter = z.enum(['ai', 'waiting_human', 'human', 'closed', 'needs_human', 'all']).default('all');

@Controller('stores/:storeId')
@UseGuards(StoreAccessGuard)
export class InboxController {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly conversations: ConversationsService,
    private readonly tickets: TicketsService,
    private readonly ai: AiClient,
    private readonly tokens: TokensService,
  ) {}

  /** A token for the real-time inbox socket (namespace /inbox). */
  @Get('realtime-token')
  @StoreRole('agent')
  realtimeToken(@CurrentStore() store: Store, @CurrentUser() user: StaffUser) {
    return { token: this.tokens.inbox({ userId: user.id, storeId: store.id }) };
  }

  /** A widget session as a test shopper, for the dashboard's "Try your assistant" panel. */
  @Post('playground')
  @StoreRole('agent')
  @HttpCode(200)
  async playground(@CurrentStore() store: Store, @CurrentUser() user: StaffUser) {
    const email = 'test@example.com';
    const [existing] = await this.db
      .select()
      .from(customers)
      .where(and(eq(customers.storeId, store.id), eq(customers.externalId, `playground:${user.id}`)));
    const customer =
      existing ??
      (
        await this.db
          .insert(customers)
          .values({ storeId: store.id, externalId: `playground:${user.id}`, name: `${user.name} (test)`, email, emailVerifiedAt: new Date() })
          .returning()
      )[0];
    return { token: this.tokens.widget({ storeId: store.id, customerId: customer.id, test: true }), widgetKey: store.widgetKey };
  }

  @Get('conversations')
  @StoreRole('agent')
  async list(
    @CurrentStore() store: Store,
    @Query({ schema: z.object({ status: statusFilter, mine: z.stringbool().optional(), includeTest: z.stringbool().optional(), q: z.string().max(100).optional() }) })
    query: { status: z.infer<typeof statusFilter>; mine?: boolean; includeTest?: boolean; q?: string },
    @CurrentUser() user: StaffUser,
  ) {
    const conditions: (SQL | undefined)[] = [eq(conversations.storeId, store.id)];
    if (query.status === 'needs_human') conditions.push(sql`${conversations.status} in ('waiting_human', 'human')`);
    else if (query.status !== 'all') conditions.push(eq(conversations.status, query.status));
    if (query.mine) conditions.push(eq(conversations.assignedAgentId, user.id));
    if (!query.includeTest) conditions.push(eq(conversations.isTest, false));
    if (query.q) conditions.push(sql`(${conversations.subject} ilike ${`%${query.q}%`} or ${customers.email} ilike ${`%${query.q}%`})`);
    const rows = await this.db
      .select({ conversation: conversations, customer: customers })
      .from(conversations)
      .innerJoin(customers, eq(customers.id, conversations.customerId))
      .where(and(...conditions))
      .orderBy(
        sql`case ${conversations.status} when 'waiting_human' then 0 when 'human' then 1 else 2 end`,
        desc(conversations.lastMessageAt),
      )
      .limit(200);
    return rows.map((r) => ({ ...conversationView(r.conversation), customer: customerView(r.customer) }));
  }

  @Get('conversations/:id')
  @StoreRole('agent')
  async get(@CurrentStore() store: Store, @Param('id', { schema: uuid }) id: string) {
    const conversation = await this.conversations.get(store.id, id);
    const [customer] = await this.db.select().from(customers).where(eq(customers.id, conversation.customerId));
    const ticket = await this.tickets.forConversation(id);
    return {
      conversation: conversationView(conversation),
      customer: customerView(customer),
      ticket: ticket ? ticketView(ticket) : null,
      messages: await this.conversations.messages(id),
    };
  }

  @Post('conversations/:id/takeover')
  @StoreRole('agent')
  @HttpCode(200)
  async takeover(@CurrentStore() store: Store, @CurrentUser() user: StaffUser, @Param('id', { schema: uuid }) id: string) {
    return conversationView(await this.conversations.takeover(store, await this.conversations.get(store.id, id), user));
  }

  @Post('conversations/:id/release')
  @StoreRole('agent')
  @HttpCode(200)
  async release(@CurrentStore() store: Store, @CurrentUser() user: StaffUser, @Param('id', { schema: uuid }) id: string) {
    return conversationView(await this.conversations.release(store, await this.conversations.get(store.id, id), user));
  }

  @Post('conversations/:id/messages')
  @StoreRole('agent')
  async reply(
    @CurrentStore() store: Store,
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: z.object({ text: z.string().trim().min(1).max(4000) }) }) body: { text: string },
  ) {
    return this.conversations.agentReply(store, await this.conversations.get(store.id, id), user, body.text);
  }

  @Post('conversations/:id/close')
  @StoreRole('agent')
  @HttpCode(200)
  async close(@CurrentStore() store: Store, @CurrentUser() user: StaffUser, @Param('id', { schema: uuid }) id: string) {
    return conversationView(await this.conversations.close(store, await this.conversations.get(store.id, id), 'agent', user));
  }

  @Patch('conversations/:id/assign')
  @StoreRole('agent')
  async assign(
    @CurrentStore() store: Store,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: z.object({ agentId: uuid.nullable() }) }) body: { agentId: string | null },
  ) {
    return conversationView(await this.conversations.assign(store, await this.conversations.get(store.id, id), body.agentId));
  }

  /** An AI draft for the agent to edit. */
  @Post('conversations/:id/suggest-reply')
  @StoreRole('agent')
  @HttpCode(200)
  async suggest(
    @CurrentStore() store: Store,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: z.object({ note: z.string().trim().max(500).optional() }) }) body: { note?: string },
  ) {
    const conversation = await this.conversations.get(store.id, id);
    const [customer] = await this.db.select().from(customers).where(eq(customers.id, conversation.customerId));
    return this.ai.suggestReply(this.conversations.shopper(store, customer), id, body.note);
  }

  @Post('conversations/:id/summary')
  @StoreRole('agent')
  @HttpCode(200)
  async summary(@CurrentStore() store: Store, @Param('id', { schema: uuid }) id: string) {
    const conversation = await this.conversations.get(store.id, id);
    const [customer] = await this.db.select().from(customers).where(eq(customers.id, conversation.customerId));
    const summary = await this.ai.summary(this.conversations.shopper(store, customer), id);
    await this.db.update(conversations).set({ aiSummary: summary as never }).where(eq(conversations.id, id));
    return summary;
  }

  // --- tickets ---

  @Get('tickets')
  @StoreRole('agent')
  listTickets(
    @CurrentStore() store: Store,
    @Query({
      schema: z.object({
        status: z.enum(['open', 'pending', 'solved', 'closed']).optional(),
        priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
        assigneeId: uuid.optional(),
      }),
    })
    query: { status?: 'open'; priority?: 'low'; assigneeId?: string },
  ) {
    return this.tickets.list(store, query);
  }

  @Post('tickets')
  @StoreRole('agent')
  async createTicket(
    @CurrentStore() store: Store,
    @Body({
      schema: z.object({
        subject: z.string().trim().min(1).max(200),
        customerId: uuid.nullable().default(null),
        priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
        note: z.string().trim().max(4000).optional(),
      }),
    })
    body: { subject: string; customerId: string | null; priority: 'normal'; note?: string },
    @CurrentUser() user: StaffUser,
  ) {
    const ticket = await this.tickets.create(store, { ...body, conversationId: null, requestedBy: 'agent' });
    if (body.note) await this.tickets.addNote(store, ticket.id, user.id, body.note);
    return ticketView(ticket);
  }

  @Get('tickets/:id')
  @StoreRole('agent')
  ticket(@CurrentStore() store: Store, @Param('id', { schema: uuid }) id: string) {
    return this.tickets.get(store, id);
  }

  @Patch('tickets/:id')
  @StoreRole('agent')
  updateTicket(
    @CurrentStore() store: Store,
    @Param('id', { schema: uuid }) id: string,
    @Body({
      schema: z
        .object({
          status: z.enum(['open', 'pending', 'solved', 'closed']),
          priority: z.enum(['low', 'normal', 'high', 'urgent']),
          assigneeId: uuid.nullable(),
          tags: z.array(z.string().trim().min(1).max(40)).max(20),
          subject: z.string().trim().min(1).max(200),
        })
        .partial(),
    })
    body: Record<string, never>,
  ) {
    return this.tickets.update(store, id, body);
  }

  @Post('tickets/:id/notes')
  @StoreRole('agent')
  addNote(
    @CurrentStore() store: Store,
    @CurrentUser() user: StaffUser,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: z.object({ body: z.string().trim().min(1).max(4000) }) }) body: { body: string },
  ) {
    return this.tickets.addNote(store, id, user.id, body.body);
  }

  // --- canned replies ---

  @Get('canned-replies')
  @StoreRole('agent')
  canned(@CurrentStore() store: Store) {
    return this.db.select().from(cannedReplies).where(eq(cannedReplies.storeId, store.id)).orderBy(cannedReplies.title);
  }

  @Post('canned-replies')
  @StoreRole('agent')
  async addCanned(
    @CurrentStore() store: Store,
    @Body({ schema: z.object({ title: z.string().trim().min(1).max(80), body: z.string().trim().min(1).max(2000) }) }) body: { title: string; body: string },
  ) {
    const [row] = await this.db.insert(cannedReplies).values({ storeId: store.id, ...body }).returning();
    return row;
  }

  @Delete('canned-replies/:id')
  @StoreRole('agent')
  @HttpCode(204)
  async deleteCanned(@CurrentStore() store: Store, @Param('id', { schema: uuid }) id: string) {
    await this.db.delete(cannedReplies).where(and(eq(cannedReplies.id, id), eq(cannedReplies.storeId, store.id)));
  }
}
