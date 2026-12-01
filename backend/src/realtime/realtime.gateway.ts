import type { Namespace, Server, Socket } from 'socket.io';
import { config } from '../config.js';
import type { TokensService } from './tokens.service.js';

const UUID = /^[0-9a-f-]{36}$/;

/**
 * Support inbox (agents). Clients connect to the `/inbox` namespace with an inbox
 * token (GET /stores/:storeId/realtime-token) and join their store's room. They can
 * also follow one conversation's live typing (`watch`).
 */
export function createInboxGateway(tokens: TokensService) {
  let server: Namespace | undefined;

  function attach(io: Server): void {
    server = io.of('/inbox');
    server.on('connection', (socket: Socket) => {
      try {
        const claims = tokens.verifyInbox(String(socket.handshake.auth?.token ?? ''));
        socket.data.claims = claims;
        void socket.join(`store:${claims.storeId}`);
      } catch {
        socket.emit('error', { code: 'unauthenticated' });
        socket.disconnect(true);
        return;
      }
      socket.on('watch', (conversationId: unknown) => {
        if (typeof conversationId === 'string' && UUID.test(conversationId)) void socket.join(`conv:${conversationId}`);
      });
      socket.on('unwatch', (conversationId: unknown) => {
        if (typeof conversationId === 'string') void socket.leave(`conv:${conversationId}`);
      });
    });
  }

  function toStore(storeId: string, event: string, payload: unknown) {
    server?.to(`store:${storeId}`).emit(event, payload);
  }

  function toConversation(conversationId: string, event: string, payload: unknown) {
    server?.to(`conv:${conversationId}`).emit(event, payload);
  }

  return { attach, toStore, toConversation };
}

export type InboxGateway = ReturnType<typeof createInboxGateway>;

/** Checks that a conversation belongs to a shopper (the widget service provides it). */
export type OwnershipCheck = (customerId: string, conversationId: string) => Promise<boolean>;

/**
 * The shopper's widget: `/widget` namespace, authenticated with the widget token.
 * Each socket joins its own conversations' rooms (`join`, acknowledged with `{ ok }`),
 * so agent replies, typing and status changes arrive live.
 */
export function createWidgetGateway(tokens: TokensService) {
  let server: Namespace | undefined;
  /** Until the widget service registers its check, no one may join a room. */
  let ownsConversation: OwnershipCheck = async () => false;

  /** Set during wiring (`WidgetService.registerSocketOwnership`). */
  function setOwnershipCheck(check: OwnershipCheck): void {
    ownsConversation = check;
  }

  function attach(io: Server): void {
    server = io.of('/widget');
    server.on('connection', (socket: Socket) => {
      try {
        socket.data.claims = tokens.verifyWidget(String(socket.handshake.auth?.token ?? ''));
      } catch {
        socket.emit('error', { code: 'unauthenticated' });
        socket.disconnect(true);
        return;
      }
      socket.on('join', async (conversationId: unknown, ack?: (result: { ok: boolean }) => void) => {
        const reply = typeof ack === 'function' ? ack : () => undefined;
        const claims = socket.data.claims as { customerId: string } | undefined;
        if (!claims || typeof conversationId !== 'string' || !UUID.test(conversationId)) return reply({ ok: false });
        if (!(await ownsConversation(claims.customerId, conversationId).catch(() => false))) return reply({ ok: false });
        await socket.join(`conv:${conversationId}`);
        reply({ ok: true });
      });
    });
  }

  function toConversation(conversationId: string, event: string, payload: unknown) {
    server?.to(`conv:${conversationId}`).emit(event, payload);
  }

  return { attach, setOwnershipCheck, toConversation };
}

export type WidgetGateway = ReturnType<typeof createWidgetGateway>;

/** CORS for Socket.IO: the dashboard's origin in production, any in development. Widget sockets: any origin. */
export function socketCors() {
  return {
    origin: config().NODE_ENV === 'production' ? [config().WEB_ORIGIN] : true,
    credentials: true,
  };
}
