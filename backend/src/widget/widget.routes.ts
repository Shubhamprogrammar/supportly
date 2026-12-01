import { type Request, type Response, Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { conversationView, type TurnEvent } from '../conversations/conversations.service.js';
import { AppException, HttpError } from '../http/errors.js';
import { limit } from '../http/rate-limit.js';
import { body, handle, param, query } from '../http/route.js';

const uuid = z.uuid();
const bearer = (header?: string) => (header?.startsWith('Bearer ') ? header.slice(7) : undefined);

const sessionSchema = z.object({
  widgetKey: z.string().min(5).max(100),
  token: z.string().max(2000).optional(),
  identity: z.object({ email: z.email().max(320), name: z.string().max(100).optional(), hash: z.string().regex(/^[0-9a-fA-F]{64}$/) }).optional(),
});

/** Ends the AI turn when the shopper's browser disconnects mid-stream. */
function abortOnClose(res: Response): AbortSignal {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  return controller.signal;
}

/** Writes TurnEvents as Server-Sent Events. An error mid-stream becomes an `error` event, then `done`. */
async function stream(res: Response, events: AsyncGenerator<TurnEvent>) {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no'); // proxies: don't buffer the stream
  res.flushHeaders();
  try {
    for await (const event of events) {
      if (res.destroyed) break;
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    }
  } catch (error) {
    const known = error instanceof HttpError;
    const payload = { type: 'error', code: known ? error.code : 'error', message: known ? error.message : 'Something went wrong.' };
    res.write(`event: error\ndata: ${JSON.stringify(payload)}\n\n`);
    res.write(`event: done\ndata: {"type":"done"}\n\n`);
  }
  res.end();
}

/**
 * /v1/widget: the chat widget's API (shoppers, no dashboard sign-in). Authenticated with the
 * widget token from POST /v1/widget/session, sent as `Authorization: Bearer <token>`.
 */
export function widgetRouter(deps: Pick<AppContext, 'widget' | 'conversations' | 'redis'>): Router {
  const { widget, conversations, redis } = deps;
  const router = Router();
  const shopper = (req: Request) => widget.fromToken(bearer(req.header('authorization')));
  const id = (req: Request) => param(req, 'id', uuid);

  /** Look and feel for the launcher (and the allowed embedding domains). */
  router.get(
    '/config',
    handle(async (req) => widget.publicConfig(await widget.storeByKey(query(req, 'key', z.string().min(5).max(100))))),
  );

  router.post(
    '/session',
    limit(30),
    handle((req) => {
      const input = body(req, sessionSchema);
      return widget.session(input.widgetKey, input.token, input.identity);
    }, 200),
  );

  router.post(
    '/verify/start',
    handle(async (req) => {
      const input = body(req, z.object({ orderNumber: z.string().trim().min(1).max(40), email: z.email().max(320) }));
      return widget.startVerification(await shopper(req), input.orderNumber, input.email, req.ip ?? '');
    }, 200),
  );

  router.post(
    '/verify/confirm',
    handle(async (req) => {
      const input = body(req, z.object({ code: z.string().trim().regex(/^\d{6}$/) }));
      return widget.confirmVerification(await shopper(req), input.code);
    }, 200),
  );

  router.post(
    '/conversations',
    handle(async (req) => {
      const input = body(req, z.object({ channel: z.enum(['chat', 'voice']).default('chat') }));
      const ctx = await shopper(req);
      const conversation = await conversations.start(ctx.store, ctx.customer, { channel: input.channel, isTest: ctx.claims.test });
      return { ...conversationView(conversation), messages: await conversations.messages(conversation.id) };
    }),
  );

  router.get(
    '/conversations/:id',
    handle(async (req) => {
      const conversationId = id(req);
      const ctx = await shopper(req);
      const conversation = await conversations.getForCustomer(ctx.customer, conversationId);
      return { ...conversationView(conversation), messages: await conversations.messages(conversationId) };
    }),
  );

  /**
   * Send a message. The answer is a Server-Sent Events stream of TurnEvents:
   * `message` (the saved shopper message, then the AI's), `delta` (reply text as it's
   * written), `tool`, `status`, `error`, and finally `done`.
   */
  router.post(
    '/conversations/:id/messages',
    handle(async (req, res) => {
      const conversationId = id(req);
      const input = body(req, z.object({ text: z.string().trim().min(1).max(4000) }));
      const ctx = await shopper(req);
      if (!(await redis.allow(`msg:${ctx.customer.id}`, 20, 60)) || !(await redis.allow(`msg:store:${ctx.store.id}`, 600, 60))) {
        throw new AppException(429, 'rate_limited', 'You are sending messages too quickly. Please wait a moment.');
      }
      const conversation = await conversations.getForCustomer(ctx.customer, conversationId);
      await stream(res, conversations.customerMessage(ctx.store, ctx.customer, conversation, input.text, abortOnClose(res)));
    }),
  );

  router.post(
    '/conversations/:id/handoff',
    handle(async (req, res) => {
      const conversationId = id(req);
      const input = body(req, z.object({ reason: z.string().trim().max(300).default('The shopper asked to talk to a person.') }));
      const ctx = await shopper(req);
      const conversation = await conversations.getForCustomer(ctx.customer, conversationId);
      await stream(res, conversations.requestHandoff(ctx.store, ctx.customer, conversation, input.reason, 'customer'));
    }),
  );

  router.post(
    '/conversations/:id/confirmations/:confirmationId',
    handle(async (req) => {
      const conversationId = id(req);
      const confirmationId = param(req, 'confirmationId', uuid);
      const input = body(req, z.object({ decision: z.enum(['approve', 'reject']) }));
      return widget.decide(await shopper(req), conversationId, confirmationId, input.decision);
    }, 200),
  );

  router.post(
    '/conversations/:id/rating',
    handle(async (req) => {
      const conversationId = id(req);
      const input = body(req, z.object({ score: z.number().int().min(1).max(5), comment: z.string().trim().max(1000).optional() }));
      const ctx = await shopper(req);
      await conversations.rate(await conversations.getForCustomer(ctx.customer, conversationId), input.score, input.comment);
    }, 204),
  );

  router.post(
    '/conversations/:id/close',
    handle(async (req) => {
      const conversationId = id(req);
      const ctx = await shopper(req);
      const conversation = await conversations.getForCustomer(ctx.customer, conversationId);
      return conversationView(await conversations.close(ctx.store, conversation, 'customer'));
    }, 200),
  );

  return router;
}
