import { Injectable, Logger } from '@nestjs/common';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { AiClient } from '../ai/ai-client.service.js';
import { ConversationsService, cardsFrom } from '../conversations/conversations.service.js';
import { InboxGateway } from '../realtime/realtime.gateway.js';
import { WidgetService } from './widget.service.js';

export const VOICE_PATH = '/v1/widget/voice';
const MAX_FRAME = 1024 * 1024;

/**
 * Real-time voice for the widget: `ws(s)://<api>/v1/widget/voice?token=<widget token>&conversation=<id>`.
 *
 * Browsers can't reach the AI service, so this relays frames both ways between the
 * shopper and Python's voice socket, adding the internal key and shopper headers.
 * The protocol is Python's (docs/websocket-protocol.md in ai-service). Finished
 * turns (`response.done`) are also saved here, so they appear in the inbox.
 */
@Injectable()
export class VoiceProxy {
  private readonly logger = new Logger(VoiceProxy.name);
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME });

  constructor(
    private readonly widget: WidgetService,
    private readonly conversations: ConversationsService,
    private readonly ai: AiClient,
    private readonly inbox: InboxGateway,
  ) {}

  attach(server: Server) {
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== VOICE_PATH && url.pathname !== `/api${VOICE_PATH}`) return; // Socket.IO handles its own path
      this.wss.handleUpgrade(req, socket, head, (client) => {
        void this.connect(client, url).catch((error: Error) => {
          this.logger.warn(`voice session failed: ${error.message}`);
          this.fail(client, 4500, 'internal_error', 'Voice is unavailable right now.');
        });
      });
    });
  }

  private fail(client: WebSocket, code: number, error: string, message: string) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify({ type: 'error', code: error, message, fatal: true }));
      client.close(code, error);
    }
  }

  private async connect(client: WebSocket, url: URL) {
    let ctx;
    try {
      ctx = await this.widget.fromToken(url.searchParams.get('token') ?? undefined);
    } catch {
      return this.fail(client, 4401, 'unauthenticated', 'Your chat session has expired. Please reload.');
    }
    if (!ctx.store.widgetSettings.voiceEnabled) return this.fail(client, 4403, 'voice_disabled', 'Voice is turned off for this store.');
    const conversationId = url.searchParams.get('conversation') ?? '';
    let conversation;
    try {
      conversation = await this.conversations.getForCustomer(ctx.customer, conversationId);
    } catch {
      return this.fail(client, 4404, 'not_found', 'Conversation not found.');
    }
    if (conversation.status !== 'ai') {
      return this.fail(client, 4409, 'human_active', 'A person is handling this chat, so voice is paused. Please type your message.');
    }

    const target = this.ai.voiceSocket(this.conversations.shopper(ctx.store, ctx.customer), conversation.id);
    const upstream = new WebSocket(target.url, { headers: target.headers, maxPayload: MAX_FRAME * 4 });
    const pending: Array<{ data: WebSocket.RawData; binary: boolean }> = [];

    client.on('message', (data, binary) => {
      if (upstream.readyState === WebSocket.OPEN) upstream.send(data, { binary });
      else if (pending.length < 50) pending.push({ data, binary });
    });
    upstream.on('open', () => {
      for (const frame of pending.splice(0)) upstream.send(frame.data, { binary: frame.binary });
    });
    upstream.on('message', (data, binary) => {
      if (client.readyState === WebSocket.OPEN) client.send(data, { binary });
      if (!binary) void this.record(conversation, Buffer.isBuffer(data) ? data.toString('utf8') : String(data));
    });
    const closeBoth = (code = 1000, reason = '') => {
      const safe = code >= 1000 && code < 5000 && code !== 1005 && code !== 1006 ? code : 1000;
      if (client.readyState === WebSocket.OPEN) client.close(safe, reason);
      if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) upstream.terminate();
    };
    upstream.on('close', (code, reason) => closeBoth(code, reason.toString()));
    upstream.on('error', (error) => {
      this.logger.warn(`AI voice socket error: ${error.message}`);
      this.fail(client, 4503, 'ai_unavailable', 'Voice is unavailable right now.');
      closeBoth();
    });
    client.on('close', () => closeBoth());
    client.on('error', () => closeBoth());
  }

  /** Save a finished voice turn as messages (and keep the inbox live). */
  private async record(
    conversation: Awaited<ReturnType<ConversationsService['getForCustomer']>>,
    raw: string,
  ) {
    let event: { type?: string; user_message?: { content?: string }; assistant_message?: { content?: string }; actions?: never[] };
    try {
      event = JSON.parse(raw);
    } catch {
      return;
    }
    if (event.type === 'response.started') this.inbox.toConversation(conversation.id, 'typing', { role: 'ai' });
    if (event.type !== 'response.done') return;
    try {
      if (event.user_message?.content) await this.conversations.addMessage(conversation, 'customer', event.user_message.content);
      if (event.assistant_message?.content) {
        await this.conversations.addMessage(conversation, 'ai', event.assistant_message.content, { cards: cardsFrom(event.actions ?? []) });
      }
    } catch (error) {
      this.logger.warn(`voice turn not saved: ${(error as Error).message}`);
    }
  }
}
