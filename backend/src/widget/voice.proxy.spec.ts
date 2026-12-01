import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import type { AiClient } from '../ai/ai-client.service.js';
import type { ConversationsService } from '../conversations/conversations.service.js';
import type { InboxGateway } from '../realtime/realtime.gateway.js';
import { createVoiceProxy, frameText } from './voice.proxy.js';
import type { WidgetService } from './widget.service.js';

const CONVERSATION = '11111111-1111-4111-8111-111111111111';
const port = (server: Server | WebSocketServer) => (server.address() as AddressInfo).port;
const open: Array<{ close(): unknown }> = [];

afterEach(() => {
  for (const thing of open.splice(0)) thing.close();
});

/** The proxy with fake services, in front of a fake AI voice socket that records what it receives. */
async function setup(options: { checkDelayMs?: number; tokenValid?: boolean } = {}) {
  const received: string[] = [];
  const upstream = new WebSocketServer({ port: 0 });
  upstream.on('connection', (socket) => socket.on('message', (data) => received.push(frameText(data))));
  await new Promise((resolve) => upstream.once('listening', resolve));

  const delay = () => new Promise((resolve) => setTimeout(resolve, options.checkDelayMs ?? 0));
  const widget = {
    fromToken: async () => {
      await delay();
      if (options.tokenValid === false) throw new Error('bad token');
      return { store: { id: 's1', widgetSettings: { voiceEnabled: true } }, customer: { id: 'c1' } };
    },
  } as unknown as WidgetService;
  const conversations = {
    getForCustomer: async () => {
      await delay();
      return { id: CONVERSATION, status: 'ai' };
    },
    shopper: () => ({ storeId: 's1', customerId: 'c1', verified: false, name: null }),
  } as unknown as ConversationsService;
  const ai = { voiceSocket: () => ({ url: `ws://127.0.0.1:${port(upstream)}`, headers: {} }) } as unknown as AiClient;
  const inbox = { toConversation: () => undefined } as unknown as InboxGateway;

  const server = createServer();
  createVoiceProxy(widget, conversations, ai, inbox).attach(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  open.push(upstream, server);
  const url = `ws://127.0.0.1:${port(server)}/v1/widget/voice?token=t&conversation=${CONVERSATION}`;
  return { received, url };
}

function connect(url: string) {
  const client = new WebSocket(url);
  open.push(client);
  return client;
}

describe('VoiceProxy', () => {
  it('forwards frames sent before its checks finish (session.start on open)', async () => {
    const { received, url } = await setup({ checkDelayMs: 50 });
    const client = connect(url);
    client.on('open', () => client.send(JSON.stringify({ type: 'session.start' })));
    await expect.poll(() => received, { timeout: 2000 }).toEqual(['{"type":"session.start"}']);
  });

  it('closes with 4401 for an invalid widget token', async () => {
    const { received, url } = await setup({ tokenValid: false });
    const client = connect(url);
    const messages: string[] = [];
    client.on('message', (data) => messages.push(frameText(data)));
    const code = await new Promise((resolve) => client.on('close', resolve));
    expect(code).toBe(4401);
    expect(JSON.parse(messages[0])).toMatchObject({ type: 'error', code: 'unauthenticated', fatal: true });
    expect(received).toEqual([]);
  });
});
