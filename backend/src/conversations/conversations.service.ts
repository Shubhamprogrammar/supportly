import { HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, eq, gte, sql } from 'drizzle-orm';
import { type AiShopper, AiClient, type AiToolAction } from '../ai/ai-client.service.js';
import type { StaffUser } from '../auth/auth.types.js';
import { AuditService } from '../common/audit.service.js';
import { AppException } from '../common/http-error.filter.js';
import type { Database } from '../db/database.js';
import {
  type Conversation,
  conversations,
  type Customer,
  customers,
  type HandoffSummary,
  type Message,
  type MessageCard,
  messages,
  type MessageRole,
  type Store,
  tickets,
  users,
} from '../db/schema.js';
import { InboxGateway, WidgetGateway } from '../realtime/realtime.gateway.js';
import { PLAN_LIMITS } from '../stores/defaults.js';
import { TicketsService } from './tickets.service.js';

/** What the widget receives while a reply is produced (also sent as SSE events). */
export type TurnEvent =
  | { type: 'message'; message: ReturnType<typeof messageView> }
  | { type: 'delta'; text: string }
  | { type: 'tool'; tool: string; status: 'started' | 'finished'; card?: MessageCard }
  | { type: 'status'; status: Conversation['status'] }
  | { type: 'error'; code: string; message: string }
  | { type: 'done' };

// Messages that say the last answer didn't help (English, Hindi, Hinglish).
const UNHAPPY =
  /\b(not helpful|doesn'?t help|didn'?t help|useless|wrong answer|you('re| are) not (helping|understanding)|talk to (a )?(human|person|agent)|real person|bakwas|samajh nahi|samjhe nahi|madad nahi|kisi insaan)\b/i;

export function messageView(m: Message, authorName?: string | null) {
  return {
    id: m.id,
    conversationId: m.conversationId,
    role: m.role,
    content: m.content,
    cards: m.cards,
    authorName: m.role === 'agent' ? (authorName ?? 'Support') : undefined,
    createdAt: m.createdAt,
  };
}

export function conversationView(c: Conversation) {
  return {
    id: c.id,
    customerId: c.customerId,
    channel: c.channel,
    status: c.status,
    assignedAgentId: c.assignedAgentId,
    subject: c.subject,
    aiSummary: c.aiSummary,
    isTest: c.isTest,
    handedOffAt: c.handedOffAt,
    closedAt: c.closedAt,
    resolvedBy: c.resolvedBy,
    lastMessageAt: c.lastMessageAt,
    messageCount: c.messageCount,
    csat: c.csat,
    createdAt: c.createdAt,
  };
}

/** Tool results → cards shown under the AI's reply (and a pending-confirmation card). */
export function cardsFrom(actions: AiToolAction[]): MessageCard[] {
  const cards: MessageCard[] = [];
  for (const action of actions) {
    if (action.display && typeof action.display.type === 'string') cards.push(action.display as MessageCard);
    if (action.status === 'awaiting_confirmation' && action.confirmation) {
      cards.push({
        type: 'confirmation',
        confirmationId: action.confirmation.confirmation_id,
        summary: action.confirmation.summary,
        expiresAt: action.confirmation.expires_at,
        tool: action.tool,
        state: 'pending',
      });
    }
    if (action.error_code === 'verification_required' && !cards.some((c) => c.type === 'verify')) {
      cards.push({ type: 'verify' });
    }
  }
  return cards;
}

@Injectable()
export class ConversationsService {
  private readonly logger = new Logger(ConversationsService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly ai: AiClient,
    private readonly tickets: TicketsService,
    private readonly inbox: InboxGateway,
    private readonly widget: WidgetGateway,
    private readonly audit: AuditService,
  ) {}

  shopper(store: Store, customer: Customer): AiShopper {
    return { storeId: store.id, customerId: customer.id, verified: customer.emailVerifiedAt !== null, name: customer.name };
  }

  // --- reading --------------------------------------------------------------------------

  async get(storeId: string, id: string): Promise<Conversation> {
    const [conversation] = await this.db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.storeId, storeId)));
    if (!conversation) throw new NotFoundException('Conversation not found.');
    return conversation;
  }

  async getForCustomer(customer: Customer, id: string): Promise<Conversation> {
    const [conversation] = await this.db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.customerId, customer.id)));
    if (!conversation) throw new NotFoundException('Conversation not found.');
    return conversation;
  }

  /** A conversation's messages, oldest first, with agents' names. */
  async messages(conversationId: string, limit = 500) {
    const rows = await this.db
      .select({ message: messages, authorName: users.name })
      .from(messages)
      .leftJoin(users, eq(users.id, messages.authorUserId))
      .where(eq(messages.conversationId, conversationId))
      .orderBy(asc(messages.createdAt))
      .limit(limit);
    return rows.map((r) => messageView(r.message, r.authorName));
  }

  // --- starting -------------------------------------------------------------------------

  /** Conversations this calendar month that count towards the plan. */
  async monthlyUsage(storeId: string) {
    const start = new Date();
    start.setUTCDate(1);
    start.setUTCHours(0, 0, 0, 0);
    const [{ n }] = await this.db
      .select({ n: count() })
      .from(conversations)
      .where(and(eq(conversations.storeId, storeId), eq(conversations.isTest, false), gte(conversations.createdAt, start)));
    return n;
  }

  async start(store: Store, customer: Customer, opts: { channel?: 'chat' | 'voice'; isTest?: boolean } = {}) {
    if (!opts.isTest && (await this.monthlyUsage(store.id)) >= PLAN_LIMITS[store.plan].conversations) {
      throw new AppException(
        HttpStatus.PAYMENT_REQUIRED,
        'plan_limit_reached',
        'This store has reached its monthly conversation limit. Please contact the store by email.',
      );
    }
    const id = await this.ai.createConversation(this.shopper(store, customer));
    const [conversation] = await this.db
      .insert(conversations)
      .values({ id, storeId: store.id, customerId: customer.id, channel: opts.channel ?? 'chat', isTest: opts.isTest ?? false })
      .returning();
    if (store.aiSettings.greeting) {
      await this.addMessage(conversation, 'ai', store.aiSettings.greeting, { notify: false, countMessage: false });
    }
    this.inbox.toStore(store.id, 'conversation.created', conversationView(conversation));
    return conversation;
  }

  // --- messages -------------------------------------------------------------------------

  async addMessage(
    conversation: Conversation,
    role: MessageRole,
    content: string,
    opts: { cards?: MessageCard[]; authorUserId?: string; authorName?: string; pendingAiSync?: boolean; notify?: boolean; countMessage?: boolean } = {},
  ) {
    const [message] = await this.db
      .insert(messages)
      .values({
        conversationId: conversation.id,
        storeId: conversation.storeId,
        role,
        content,
        cards: opts.cards ?? [],
        authorUserId: opts.authorUserId ?? null,
        pendingAiSync: opts.pendingAiSync ?? false,
      })
      .returning();
    await this.db
      .update(conversations)
      .set({
        lastMessageAt: message.createdAt,
        messageCount: opts.countMessage === false ? conversations.messageCount : sql`${conversations.messageCount} + 1`,
        subject: role === 'customer' && !conversation.subject ? content.slice(0, 120) : conversation.subject,
      })
      .where(eq(conversations.id, conversation.id));
    const view = messageView(message, opts.authorName);
    if (opts.notify !== false) {
      this.widget.toConversation(conversation.id, 'message', view);
      this.inbox.toConversation(conversation.id, 'message', view);
      this.inbox.toStore(conversation.storeId, 'conversation.updated', { id: conversation.id, lastMessageAt: message.createdAt, preview: content.slice(0, 140), role });
    }
    return view;
  }

  /**
   * A shopper's message. While the AI has the chat, its reply streams back as events;
   * while a person has it (or it's waiting for one), the message just goes to the inbox.
   */
  async *customerMessage(store: Store, customer: Customer, conversation: Conversation, text: string, signal?: AbortSignal): AsyncGenerator<TurnEvent> {
    if (conversation.status === 'closed') {
      await this.db.update(conversations).set({ status: 'ai', closedAt: null, resolvedBy: null }).where(eq(conversations.id, conversation.id));
      conversation = { ...conversation, status: 'ai' };
    }
    const sent = await this.addMessage(conversation, 'customer', text, { pendingAiSync: conversation.status !== 'ai', notify: false });
    this.inbox.toConversation(conversation.id, 'message', sent);
    this.inbox.toStore(store.id, 'conversation.updated', { id: conversation.id, lastMessageAt: sent.createdAt, preview: text.slice(0, 140), role: 'customer' });
    yield { type: 'message', message: sent };

    if (conversation.status !== 'ai') {
      yield { type: 'done' };
      return;
    }

    // Automatic handover when the shopper keeps saying the answers don't help.
    if (store.aiSettings.handoffEnabled && UNHAPPY.test(text)) {
      const failed = conversation.failedReplies + 1;
      await this.db.update(conversations).set({ failedReplies: failed }).where(eq(conversations.id, conversation.id));
      if (store.aiSettings.maxFailedReplies > 0 && failed >= store.aiSettings.maxFailedReplies) {
        yield* this.requestHandoff(store, customer, conversation, 'The shopper said the answers did not help.', 'rule');
        return;
      }
    }

    yield* this.aiTurn(store, customer, conversation, text, signal);
  }

  private async *aiTurn(store: Store, customer: Customer, conversation: Conversation, text: string, signal?: AbortSignal): AsyncGenerator<TurnEvent> {
    this.inbox.toConversation(conversation.id, 'typing', { role: 'ai' });
    let reply = '';
    let finished = false;
    const actions: AiToolAction[] = [];
    try {
      for await (const event of this.ai.chatStream(this.shopper(store, customer), conversation.id, text, signal)) {
        switch (event.event) {
          case 'delta':
            reply += event.data.text;
            yield { type: 'delta', text: event.data.text };
            break;
          case 'tool_started':
            yield { type: 'tool', tool: event.data.tool, status: 'started' };
            break;
          case 'tool': {
            const action = event.data as AiToolAction;
            actions.push(action);
            const [card] = cardsFrom([action]);
            yield { type: 'tool', tool: action.tool, status: 'finished', ...(card ? { card } : {}) };
            break;
          }
          case 'done': {
            finished = true;
            const assistant = event.data.assistant_message;
            const meta = assistant?.metadata ?? {};
            const saved = await this.addMessage(conversation, 'ai', assistant?.content ?? reply, {
              cards: cardsFrom(event.data.actions ?? actions),
              notify: false,
            });
            this.inbox.toConversation(conversation.id, 'message', saved);
            await this.db
              .update(conversations)
              .set({
                inputTokens: sql`${conversations.inputTokens} + ${Number(meta.input_tokens) || 0}`,
                outputTokens: sql`${conversations.outputTokens} + ${Number(meta.output_tokens) || 0}`,
              })
              .where(eq(conversations.id, conversation.id));
            yield { type: 'message', message: saved };
            break;
          }
          case 'error':
            yield { type: 'error', code: event.data.code ?? 'ai_error', message: event.data.message ?? 'The assistant could not reply.' };
            break;
        }
      }
    } catch (error) {
      const e = error as AppException;
      this.logger.warn(`AI turn failed for ${conversation.id}: ${e.message}`);
      yield { type: 'error', code: (e.getResponse?.() as { code?: string })?.code ?? 'ai_unavailable', message: 'The assistant is unavailable right now.' };
    }
    if (!finished && actions.some((a) => a.tool === 'handoff_to_human' && a.status === 'succeeded')) {
      // The reply failed after the handover was made: the shopper still needs to know.
      await this.addMessage(conversation, 'system', 'A member of our team will take over this chat.');
    }
    const [latest] = await this.db.select({ status: conversations.status }).from(conversations).where(eq(conversations.id, conversation.id));
    if (latest && latest.status !== conversation.status) yield { type: 'status', status: latest.status };
    yield { type: 'done' };
  }

  // --- handover -------------------------------------------------------------------------

  /** The shopper pressed "Talk to a person" (or a rule fired). Python summarises, then calls receiveHandoff. */
  async *requestHandoff(store: Store, customer: Customer, conversation: Conversation, reason: string, by: 'customer' | 'rule'): AsyncGenerator<TurnEvent> {
    if (!store.aiSettings.handoffEnabled) {
      const email = store.supportEmail ? ` You can email us at ${store.supportEmail}.` : '';
      yield { type: 'message', message: await this.addMessage(conversation, 'system', `Live support isn't available in this chat.${email}`) };
      yield { type: 'done' };
      return;
    }
    if (conversation.status === 'waiting_human' || conversation.status === 'human') {
      yield { type: 'done' };
      return;
    }
    try {
      await this.ai.handoff(this.shopper(store, customer), conversation.id, reason, by);
    } catch (error) {
      // The AI service is down: hand over anyway, without its summary.
      this.logger.warn(`handoff summary unavailable: ${(error as Error).message}`);
      await this.receiveHandoff(store, {
        conversationId: conversation.id,
        customerId: customer.id,
        reason,
        priority: 'normal',
        requestedBy: by,
        summary: null,
      });
    }
    yield { type: 'status', status: 'waiting_human' };
    yield { type: 'done' };
  }

  /** Python (or the fallback above) asks for a person: open a ticket, alert the team. */
  async receiveHandoff(
    store: Store,
    input: {
      conversationId: string;
      customerId: string;
      reason: string;
      priority: 'low' | 'normal' | 'high' | 'urgent';
      requestedBy: 'assistant' | 'customer' | 'rule';
      summary: HandoffSummary | null;
    },
  ) {
    const conversation = await this.get(store.id, input.conversationId);
    if (conversation.customerId !== input.customerId) throw new NotFoundException('Conversation not found.');
    const [open] = await this.db
      .select()
      .from(tickets)
      .where(and(eq(tickets.conversationId, conversation.id), sql`${tickets.status} in ('open', 'pending')`));
    const ticket =
      open ??
      (await this.tickets.create(store, {
        conversationId: conversation.id,
        customerId: conversation.customerId,
        subject: input.summary?.issue || conversation.subject || input.reason,
        reason: input.reason,
        priority: input.priority,
        requestedBy: input.requestedBy,
        aiSummary: input.summary,
      }));
    const [updated] = await this.db
      .update(conversations)
      .set({ status: 'waiting_human', handedOffAt: new Date(), aiSummary: input.summary ?? conversation.aiSummary, failedReplies: 0 })
      .where(eq(conversations.id, conversation.id))
      .returning();
    const hours = store.aiSettings.businessHours ? ` Our team is available ${store.aiSettings.businessHours}.` : '';
    await this.addMessage(updated, 'system', `Connecting you with a member of our team. They'll reply here.${hours}`, { countMessage: false });
    this.widget.toConversation(conversation.id, 'status', { status: 'waiting_human' });
    this.inbox.toStore(store.id, 'conversation.handoff', { ...conversationView(updated), ticketNumber: ticket.number, priority: ticket.priority });
    await this.audit.record({ storeId: store.id, actorType: input.requestedBy === 'assistant' ? 'ai' : 'customer', action: 'conversation.handoff', targetType: 'conversation', targetId: conversation.id, details: { ticket: ticket.number, reason: input.reason } });
    return { ticketId: ticket.id, ticketNumber: ticket.number };
  }

  // --- agents ---------------------------------------------------------------------------

  async takeover(store: Store, conversation: Conversation, agent: StaffUser) {
    const [updated] = await this.db
      .update(conversations)
      .set({ status: 'human', assignedAgentId: agent.id, handedOffAt: conversation.handedOffAt ?? new Date() })
      .where(eq(conversations.id, conversation.id))
      .returning();
    await this.addMessage(updated, 'system', `${agent.name} from our team has joined the chat.`, { countMessage: false });
    this.widget.toConversation(conversation.id, 'status', { status: 'human', agentName: agent.name });
    this.inbox.toStore(store.id, 'conversation.updated', conversationView(updated));
    await this.tickets.assignForConversation(conversation.id, agent.id);
    return updated;
  }

  async agentReply(store: Store, conversation: Conversation, agent: StaffUser, text: string) {
    if (conversation.status === 'ai' || conversation.status === 'waiting_human' || conversation.status === 'closed') {
      conversation = await this.takeover(store, conversation, agent);
    }
    const view = await this.addMessage(conversation, 'agent', text, { authorUserId: agent.id, authorName: agent.name, pendingAiSync: true });
    if (!conversation.firstAgentReplyAt) {
      await this.db.update(conversations).set({ firstAgentReplyAt: new Date() }).where(eq(conversations.id, conversation.id));
    }
    return view;
  }

  /** Copy the messages exchanged with the agent to the AI, so it has the context. */
  private async syncToAi(store: Store, conversation: Conversation) {
    const pending = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, conversation.id), eq(messages.pendingAiSync, true)))
      .orderBy(asc(messages.createdAt));
    if (!pending.length) return;
    const [customer] = await this.db.select().from(customers).where(eq(customers.id, conversation.customerId));
    await this.ai.appendMessages(
      this.shopper(store, customer),
      conversation.id,
      pending.map((m) => ({
        role: m.role === 'customer' ? ('user' as const) : ('assistant' as const),
        author: m.role === 'customer' ? ('customer' as const) : m.role === 'agent' ? ('agent' as const) : ('system' as const),
        content: m.content.slice(0, 8000),
      })),
    );
    await this.db
      .update(messages)
      .set({ pendingAiSync: false })
      .where(and(eq(messages.conversationId, conversation.id), eq(messages.pendingAiSync, true)));
  }

  /** The agent hands the chat back to the AI. */
  async release(store: Store, conversation: Conversation, agent: StaffUser) {
    await this.syncToAi(store, conversation).catch((e: Error) => this.logger.warn(`AI sync failed: ${e.message}`));
    const [updated] = await this.db
      .update(conversations)
      .set({ status: 'ai' })
      .where(eq(conversations.id, conversation.id))
      .returning();
    await this.addMessage(updated, 'system', `${agent.name} handed the chat back to our assistant. Ask anything else here.`, { countMessage: false });
    this.widget.toConversation(conversation.id, 'status', { status: 'ai' });
    this.inbox.toStore(store.id, 'conversation.updated', conversationView(updated));
    return updated;
  }

  async close(store: Store, conversation: Conversation, by: 'agent' | 'customer', agent?: StaffUser) {
    await this.syncToAi(store, conversation).catch(() => undefined);
    const resolvedBy = conversation.handedOffAt ? 'agent' : 'ai';
    const [updated] = await this.db
      .update(conversations)
      .set({ status: 'closed', closedAt: new Date(), resolvedBy })
      .where(eq(conversations.id, conversation.id))
      .returning();
    if (by === 'agent') {
      await this.addMessage(updated, 'system', 'This chat was closed. Send a message any time to start again.', { countMessage: false });
      await this.tickets.solveForConversation(conversation.id);
    }
    this.widget.toConversation(conversation.id, 'status', { status: 'closed' });
    this.inbox.toStore(store.id, 'conversation.updated', conversationView(updated));
    if (agent) await this.audit.record({ storeId: store.id, actorType: 'user', actorId: agent.id, action: 'conversation.closed', targetId: conversation.id });
    return updated;
  }

  async assign(store: Store, conversation: Conversation, agentId: string | null) {
    const [updated] = await this.db.update(conversations).set({ assignedAgentId: agentId }).where(eq(conversations.id, conversation.id)).returning();
    if (agentId) await this.tickets.assignForConversation(conversation.id, agentId);
    this.inbox.toStore(store.id, 'conversation.updated', conversationView(updated));
    return updated;
  }

  async rate(conversation: Conversation, score: number, comment?: string) {
    await this.db.update(conversations).set({ csat: score, csatComment: comment ?? null }).where(eq(conversations.id, conversation.id));
    this.inbox.toStore(conversation.storeId, 'conversation.updated', { id: conversation.id, csat: score });
  }

  /** Mark a confirmation card on an earlier message as answered. */
  async markConfirmation(conversationId: string, confirmationId: string, state: 'approved' | 'rejected' | 'failed') {
    const rows = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, conversationId), sql`${messages.cards} @> ${JSON.stringify([{ confirmationId }])}::jsonb`));
    for (const row of rows) {
      const cards = row.cards.map((c) => (c.confirmationId === confirmationId ? { ...c, state } : c));
      await this.db.update(messages).set({ cards }).where(eq(messages.id, row.id));
    }
  }
}
