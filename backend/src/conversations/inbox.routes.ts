import { Router } from 'express';
import { z } from 'zod';
import { customerView } from '../catalog/views.js';
import type { AppContext } from '../context.js';
import { currentStore, currentUser } from '../http/request.js';
import { body, handle, param, parse } from '../http/route.js';
import { conversationView } from './conversations.service.js';
import { ticketView } from './tickets.service.js';

const uuid = z.uuid();
const statusFilter = z.enum(['ai', 'waiting_human', 'human', 'closed', 'needs_human', 'all']).default('all');
const listQuery = z.object({
  status: statusFilter,
  mine: z.stringbool().optional(),
  includeTest: z.stringbool().optional(),
  q: z.string().max(100).optional(),
});
const ticketsQuery = z.object({
  status: z.enum(['open', 'pending', 'solved', 'closed']).optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  assigneeId: uuid.optional(),
});
const createTicketSchema = z.object({
  subject: z.string().trim().min(1).max(200),
  customerId: uuid.nullable().default(null),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'),
  note: z.string().trim().max(4000).optional(),
});
const updateTicketSchema = z
  .object({
    status: z.enum(['open', 'pending', 'solved', 'closed']),
    priority: z.enum(['low', 'normal', 'high', 'urgent']),
    assigneeId: uuid.nullable(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20),
    subject: z.string().trim().min(1).max(200),
  })
  .partial();

/** /stores/:storeId: the support inbox, tickets and canned replies (agents and up). */
export function inboxRouter(
  deps: Pick<AppContext, 'conversations' | 'inboxService' | 'tickets' | 'cannedReplies' | 'tokens' | 'storeRole'>,
): Router {
  const { conversations: convs, inboxService: inbox, tickets, cannedReplies, tokens, storeRole } = deps;
  const router = Router({ mergeParams: true });
  const agent = storeRole('agent');
  const id = (req: Parameters<typeof currentStore>[0]) => param(req, 'id', uuid);

  /** A token for the real-time inbox socket (namespace /inbox). */
  router.get(
    '/realtime-token',
    agent,
    handle((req) => ({ token: tokens.inbox({ userId: currentUser(req).id, storeId: currentStore(req).id }) })),
  );

  /** A widget session as a test shopper, for the dashboard's "Try your assistant" panel. */
  router.post(
    '/playground',
    agent,
    handle(async (req) => {
      const store = currentStore(req);
      const customer = await inbox.playgroundCustomer(store, currentUser(req));
      return { token: tokens.widget({ storeId: store.id, customerId: customer.id, test: true }), widgetKey: store.widgetKey };
    }, 200),
  );

  router.get(
    '/conversations',
    agent,
    handle(async (req) => {
      const rows = await inbox.list(currentStore(req), currentUser(req), parse(listQuery, req.query));
      return rows.map((r) => ({ ...conversationView(r.conversation), customer: customerView(r.customer) }));
    }),
  );

  router.get(
    '/conversations/:id',
    agent,
    handle(async (req) => {
      const { conversation, customer, ticket, messages } = await inbox.detail(currentStore(req), id(req));
      return {
        conversation: conversationView(conversation),
        customer: customerView(customer),
        ticket: ticket ? ticketView(ticket) : null,
        messages,
      };
    }),
  );

  router.post(
    '/conversations/:id/takeover',
    agent,
    handle(async (req) => {
      const store = currentStore(req);
      return conversationView(await convs.takeover(store, await convs.get(store.id, id(req)), currentUser(req)));
    }, 200),
  );

  router.post(
    '/conversations/:id/release',
    agent,
    handle(async (req) => {
      const store = currentStore(req);
      return conversationView(await convs.release(store, await convs.get(store.id, id(req)), currentUser(req)));
    }, 200),
  );

  router.post(
    '/conversations/:id/messages',
    agent,
    handle(async (req) => {
      const store = currentStore(req);
      const conversationId = id(req);
      const input = body(req, z.object({ text: z.string().trim().min(1).max(4000) }));
      return convs.agentReply(store, await convs.get(store.id, conversationId), currentUser(req), input.text);
    }),
  );

  router.post(
    '/conversations/:id/close',
    agent,
    handle(async (req) => {
      const store = currentStore(req);
      return conversationView(await convs.close(store, await convs.get(store.id, id(req)), 'agent', currentUser(req)));
    }, 200),
  );

  router.patch(
    '/conversations/:id/assign',
    agent,
    handle(async (req) => {
      const store = currentStore(req);
      const conversationId = id(req);
      const input = body(req, z.object({ agentId: uuid.nullable() }));
      return conversationView(await convs.assign(store, await convs.get(store.id, conversationId), input.agentId));
    }),
  );

  /** An AI draft for the agent to edit. */
  router.post(
    '/conversations/:id/suggest-reply',
    agent,
    handle(async (req) => {
      const input = body(req, z.object({ note: z.string().trim().max(500).optional() }));
      return inbox.suggestReply(currentStore(req), id(req), input.note);
    }, 200),
  );

  router.post(
    '/conversations/:id/summary',
    agent,
    handle(async (req) => {
      return inbox.refreshSummary(currentStore(req), id(req));
    }, 200),
  );

  // --- tickets ---

  router.get('/tickets', agent, handle((req) => tickets.list(currentStore(req), parse(ticketsQuery, req.query))));

  router.post(
    '/tickets',
    agent,
    handle(async (req) => {
      const store = currentStore(req);
      const input = body(req, createTicketSchema);
      const ticket = await tickets.create(store, { ...input, conversationId: null, requestedBy: 'agent' });
      if (input.note) await tickets.addNote(store, ticket.id, currentUser(req).id, input.note);
      return ticketView(ticket);
    }),
  );

  router.get('/tickets/:id', agent, handle((req) => tickets.get(currentStore(req), id(req))));

  router.patch(
    '/tickets/:id',
    agent,
    handle((req) => {
      const ticketId = id(req);
      return tickets.update(currentStore(req), ticketId, body(req, updateTicketSchema));
    }),
  );

  router.post(
    '/tickets/:id/notes',
    agent,
    handle((req) => {
      const ticketId = id(req);
      const input = body(req, z.object({ body: z.string().trim().min(1).max(4000) }));
      return tickets.addNote(currentStore(req), ticketId, currentUser(req).id, input.body);
    }),
  );

  // --- canned replies ---

  router.get(
    '/canned-replies',
    agent,
    handle((req) => cannedReplies.list(currentStore(req))),
  );

  router.post(
    '/canned-replies',
    agent,
    handle(async (req) => {
      const input = body(req, z.object({ title: z.string().trim().min(1).max(80), body: z.string().trim().min(1).max(2000) }));
      return cannedReplies.create(currentStore(req), input);
    }),
  );

  router.delete(
    '/canned-replies/:id',
    agent,
    handle(async (req) => {
      await cannedReplies.remove(currentStore(req), id(req));
    }, 204),
  );

  return router;
}
