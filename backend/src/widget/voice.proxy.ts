import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { AiClient } from '../ai/ai-client.service.js';
import { ConversationsService, cardsFrom } from '../conversations/conversations.service.js';
import { InboxGateway } from '../realtime/realtime.gateway.js';
import { WidgetService } from './widget.service.js';
import { createLogger } from '../http/logger.js';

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
/** A text frame's contents (ws hands over a Buffer, an array of Buffers or an ArrayBuffer). */
export function frameText(data: WebSocket.RawData): string {
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8');
  return Buffer.from(data).toString('utf8');
}

interface Frame {
  data: WebSocket.RawData;
  binary: boolean;
}

export function createVoiceProxy(widget: WidgetService, conversations: ConversationsService, ai: AiClient, inbox: InboxGateway) {
  const logger = createLogger('VoiceProxy');
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME });

  function attach(server: Server) {
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== VOICE_PATH && url.pathname !== `/api${VOICE_PATH}`) return; // Socket.IO handles its own path
      wss.handleUpgrade(req, socket, head, (client) => {
        // Frames the browser sends right away (session.start) arrive while the checks below
        // are still running: keep them and forward them once the AI socket is open.
        const pending: Frame[] = [];
        const early = (data: WebSocket.RawData, binary: boolean) => {
          if (pending.length < 50) pending.push({ data, binary });
        };
        client.on('message', early);
        void connect(client, url, pending, early).catch((error: Error) => {
          logger.warn(`voice session failed: ${error.message}`);
          fail(client, 4500, 'internal_error', 'Voice is unavailable right now.');
        });
      });
    });
  }

  function fail(client: WebSocket, code: number, error: string, message: string) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify({ type: 'error', code: error, message, fatal: true }));
      client.close(code, error);
    }
  }

  async function connect(client: WebSocket, url: URL, pending: Frame[], early: (data: WebSocket.RawData, binary: boolean) => void) {
    let ctx;
    try {
      ctx = await widget.fromToken(url.searchParams.get('token') ?? undefined);
    } catch {
      return fail(client, 4401, 'unauthenticated', 'Your chat session has expired. Please reload.');
    }
    if (!ctx.store.widgetSettings.voiceEnabled) return fail(client, 4403, 'voice_disabled', 'Voice is turned off for this store.');
    const conversationId = url.searchParams.get('conversation') ?? '';
    let conversation;
    try {
      conversation = await conversations.getForCustomer(ctx.customer, conversationId);
    } catch {
      return fail(client, 4404, 'not_found', 'Conversation not found.');
    }
    if (conversation.status !== 'ai') {
      return fail(client, 4409, 'human_active', 'A person is handling this chat, so voice is paused. Please type your message.');
    }

    const target = ai.voiceSocket(conversations.shopper(ctx.store, ctx.customer), conversation.id);
    const upstream = new WebSocket(target.url, {
      headers: target.headers,
      maxPayload: MAX_FRAME * 4,
    });
    client.off('message', early);
    client.on('message', (data, binary) => {
      if (upstream.readyState === WebSocket.OPEN) upstream.send(data, { binary });
      else if (pending.length < 50) pending.push({ data, binary });
    });
    upstream.on('open', () => {
      for (const frame of pending.splice(0)) upstream.send(frame.data, { binary: frame.binary });
    });
    upstream.on('message', (data, binary) => {
      if (client.readyState === WebSocket.OPEN) client.send(data, { binary });
      if (!binary) void record(conversation, frameText(data));
    });
    const closeBoth = (code = 1000, reason = '') => {
      const safe = code >= 1000 && code < 5000 && code !== 1005 && code !== 1006 ? code : 1000;
      if (client.readyState === WebSocket.OPEN) client.close(safe, reason);
      if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) upstream.terminate();
    };
    upstream.on('close', (code, reason) => closeBoth(code, reason.toString()));
    upstream.on('error', (error) => {
      logger.warn(`AI voice socket error: ${error.message}`);
      fail(client, 4503, 'ai_unavailable', 'Voice is unavailable right now.');
      closeBoth();
    });
    client.on('close', () => closeBoth());
    client.on('error', () => closeBoth());
  }

  /** Save a finished voice turn as messages (and keep the inbox live). */
  async function record(conversation: Awaited<ReturnType<ConversationsService['getForCustomer']>>, raw: string) {
    let event: {
      type?: string;
      user_message?: { content?: string };
      assistant_message?: { content?: string };
      actions?: never[];
    };
    try {
      event = JSON.parse(raw);
    } catch {
      return;
    }
    if (event.type === 'response.started') inbox.toConversation(conversation.id, 'typing', { role: 'ai' });
    if (event.type !== 'response.done') return;
    try {
      if (event.user_message?.content) await conversations.addMessage(conversation, 'customer', event.user_message.content);
      if (event.assistant_message?.content) {
        await conversations.addMessage(conversation, 'ai', event.assistant_message.content, { cards: cardsFrom(event.actions ?? []) });
      }
    } catch (error) {
      logger.warn(`voice turn not saved: ${(error as Error).message}`);
    }
  }
  return { attach };
}

export type VoiceProxy = ReturnType<typeof createVoiceProxy>;
