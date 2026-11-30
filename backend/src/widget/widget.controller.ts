import { Body, Controller, Get, Headers, HttpCode, Ip, Param, Post, Query, Res } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { AppException } from '../common/http-error.filter.js';
import { RedisService } from '../common/redis.service.js';
import { ConversationsService, conversationView, type TurnEvent } from '../conversations/conversations.service.js';
import { WidgetService } from './widget.service.js';

const uuid = z.uuid();
const bearer = (header?: string) => (header?.startsWith('Bearer ') ? header.slice(7) : undefined);

/**
 * The chat widget's API (shoppers). Authenticated with the widget token from
 * POST /v1/widget/session, sent as `Authorization: Bearer <token>`.
 */
@Public()
@Controller('v1/widget')
export class WidgetController {
  constructor(
    private readonly widget: WidgetService,
    private readonly conversations: ConversationsService,
    private readonly redis: RedisService,
  ) {}

  /** Look and feel for the launcher (and the allowed embedding domains). */
  @Get('config')
  async config(@Query('key', { schema: z.string().min(5).max(100) }) key: string) {
    return this.widget.publicConfig(await this.widget.storeByKey(key));
  }

  @Post('session')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  session(
    @Body({
      schema: z.object({
        widgetKey: z.string().min(5).max(100),
        token: z.string().max(2000).optional(),
        identity: z.object({ email: z.email().max(320), name: z.string().max(100).optional(), hash: z.string().regex(/^[0-9a-fA-F]{64}$/) }).optional(),
      }),
    })
    body: { widgetKey: string; token?: string; identity?: { email: string; name?: string; hash: string } },
  ) {
    return this.widget.session(body.widgetKey, body.token, body.identity);
  }

  @Post('verify/start')
  @HttpCode(200)
  async verifyStart(
    @Headers('authorization') auth: string | undefined,
    @Ip() ip: string,
    @Body({ schema: z.object({ orderNumber: z.string().trim().min(1).max(40), email: z.email().max(320) }) }) body: { orderNumber: string; email: string },
  ) {
    return this.widget.startVerification(await this.widget.fromToken(bearer(auth)), body.orderNumber, body.email, ip);
  }

  @Post('verify/confirm')
  @HttpCode(200)
  async verifyConfirm(
    @Headers('authorization') auth: string | undefined,
    @Body({ schema: z.object({ code: z.string().trim().regex(/^\d{6}$/) }) }) body: { code: string },
  ) {
    return this.widget.confirmVerification(await this.widget.fromToken(bearer(auth)), body.code);
  }

  @Post('conversations')
  async start(
    @Headers('authorization') auth: string | undefined,
    @Body({ schema: z.object({ channel: z.enum(['chat', 'voice']).default('chat') }) }) body: { channel: 'chat' | 'voice' },
  ) {
    const ctx = await this.widget.fromToken(bearer(auth));
    const conversation = await this.conversations.start(ctx.store, ctx.customer, { channel: body.channel, isTest: ctx.claims.test });
    return { ...conversationView(conversation), messages: await this.conversations.messages(conversation.id) };
  }

  @Get('conversations/:id')
  async get(@Headers('authorization') auth: string | undefined, @Param('id', { schema: uuid }) id: string) {
    const ctx = await this.widget.fromToken(bearer(auth));
    const conversation = await this.conversations.getForCustomer(ctx.customer, id);
    return { ...conversationView(conversation), messages: await this.conversations.messages(id) };
  }

  /**
   * Send a message. The answer is a Server-Sent Events stream of TurnEvents:
   * `message` (the saved shopper message, then the AI's), `delta` (reply text as it's
   * written), `tool`, `status`, `error`, and finally `done`.
   */
  @Post('conversations/:id/messages')
  async send(
    @Headers('authorization') auth: string | undefined,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: z.object({ text: z.string().trim().min(1).max(4000) }) }) body: { text: string },
    @Res() res: Response,
  ) {
    const ctx = await this.widget.fromToken(bearer(auth));
    if (!(await this.redis.allow(`msg:${ctx.customer.id}`, 20, 60)) || !(await this.redis.allow(`msg:store:${ctx.store.id}`, 600, 60))) {
      throw new AppException(429, 'rate_limited', 'You are sending messages too quickly. Please wait a moment.');
    }
    const conversation = await this.conversations.getForCustomer(ctx.customer, id);
    await this.stream(res, this.conversations.customerMessage(ctx.store, ctx.customer, conversation, body.text, this.abortOnClose(res)));
  }

  @Post('conversations/:id/handoff')
  async handoff(
    @Headers('authorization') auth: string | undefined,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: z.object({ reason: z.string().trim().max(300).default('The shopper asked to talk to a person.') }) }) body: { reason: string },
    @Res() res: Response,
  ) {
    const ctx = await this.widget.fromToken(bearer(auth));
    const conversation = await this.conversations.getForCustomer(ctx.customer, id);
    await this.stream(res, this.conversations.requestHandoff(ctx.store, ctx.customer, conversation, body.reason, 'customer'));
  }

  @Post('conversations/:id/confirmations/:confirmationId')
  @HttpCode(200)
  async decide(
    @Headers('authorization') auth: string | undefined,
    @Param('id', { schema: uuid }) id: string,
    @Param('confirmationId', { schema: uuid }) confirmationId: string,
    @Body({ schema: z.object({ decision: z.enum(['approve', 'reject']) }) }) body: { decision: 'approve' | 'reject' },
  ) {
    return this.widget.decide(await this.widget.fromToken(bearer(auth)), id, confirmationId, body.decision);
  }

  @Post('conversations/:id/rating')
  @HttpCode(204)
  async rate(
    @Headers('authorization') auth: string | undefined,
    @Param('id', { schema: uuid }) id: string,
    @Body({ schema: z.object({ score: z.number().int().min(1).max(5), comment: z.string().trim().max(1000).optional() }) }) body: { score: number; comment?: string },
  ) {
    const ctx = await this.widget.fromToken(bearer(auth));
    await this.conversations.rate(await this.conversations.getForCustomer(ctx.customer, id), body.score, body.comment);
  }

  @Post('conversations/:id/close')
  @HttpCode(200)
  async close(@Headers('authorization') auth: string | undefined, @Param('id', { schema: uuid }) id: string) {
    const ctx = await this.widget.fromToken(bearer(auth));
    const conversation = await this.conversations.getForCustomer(ctx.customer, id);
    return conversationView(await this.conversations.close(ctx.store, conversation, 'customer'));
  }

  // --- SSE plumbing ---

  private abortOnClose(res: Response): AbortSignal {
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    return controller.signal;
  }

  private async stream(res: Response, events: AsyncGenerator<TurnEvent>) {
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
      const e = error as AppException;
      const body = (e.getResponse?.() ?? {}) as { code?: string; message?: string };
      res.write(`event: error\ndata: ${JSON.stringify({ type: 'error', code: body.code ?? 'error', message: body.message ?? 'Something went wrong.' })}\n\n`);
      res.write(`event: done\ndata: {"type":"done"}\n\n`);
    }
    res.end();
  }
}
