import { Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { config } from '../config.js';
import { TokensService } from './tokens.service.js';

const corsOrigin = () => (config().NODE_ENV === 'production' ? [config().WEB_ORIGIN] : true);

/**
 * Support inbox (agents). Clients connect to the `/inbox` namespace with an inbox
 * token (GET /stores/:storeId/realtime-token) and join their store's room. They can
 * also follow one conversation's live typing (`watch`).
 */
@WebSocketGateway({ namespace: '/inbox', cors: { origin: corsOrigin(), credentials: true } })
export class InboxGateway implements OnGatewayConnection {
  private readonly logger = new Logger(InboxGateway.name);
  @WebSocketServer() server!: Namespace;

  constructor(private readonly tokens: TokensService) {}

  handleConnection(socket: Socket) {
    try {
      const claims = this.tokens.verifyInbox(String(socket.handshake.auth?.token ?? ''));
      socket.data.claims = claims;
      void socket.join(`store:${claims.storeId}`);
    } catch {
      socket.emit('error', { code: 'unauthenticated' });
      socket.disconnect(true);
    }
  }

  @SubscribeMessage('watch')
  watch(@ConnectedSocket() socket: Socket, @MessageBody() conversationId: string) {
    if (typeof conversationId === 'string' && /^[0-9a-f-]{36}$/.test(conversationId)) {
      void socket.join(`conv:${conversationId}`);
    }
  }

  @SubscribeMessage('unwatch')
  unwatch(@ConnectedSocket() socket: Socket, @MessageBody() conversationId: string) {
    if (typeof conversationId === 'string') void socket.leave(`conv:${conversationId}`);
  }

  toStore(storeId: string, event: string, payload: unknown) {
    this.server?.to(`store:${storeId}`).emit(event, payload);
  }

  toConversation(conversationId: string, event: string, payload: unknown) {
    this.server?.to(`conv:${conversationId}`).emit(event, payload);
  }
}

/**
 * The shopper's widget: `/widget` namespace, authenticated with the widget token.
 * Each socket joins its own conversations' rooms (`join`), so agent replies,
 * typing and status changes arrive live.
 */
@WebSocketGateway({ namespace: '/widget', cors: { origin: true } })
export class WidgetGateway implements OnGatewayConnection {
  @WebSocketServer() server!: Namespace;

  /** Set by WidgetModule: checks that a conversation belongs to the socket's shopper. */
  ownsConversation: (customerId: string, conversationId: string) => Promise<boolean> = async () => false;

  constructor(private readonly tokens: TokensService) {}

  handleConnection(socket: Socket) {
    try {
      socket.data.claims = this.tokens.verifyWidget(String(socket.handshake.auth?.token ?? ''));
    } catch {
      socket.emit('error', { code: 'unauthenticated' });
      socket.disconnect(true);
    }
  }

  @SubscribeMessage('join')
  async join(@ConnectedSocket() socket: Socket, @MessageBody() conversationId: string) {
    const claims = socket.data.claims as { customerId: string } | undefined;
    if (!claims || typeof conversationId !== 'string' || !/^[0-9a-f-]{36}$/.test(conversationId)) return { ok: false };
    if (!(await this.ownsConversation(claims.customerId, conversationId))) return { ok: false };
    await socket.join(`conv:${conversationId}`);
    return { ok: true };
  }

  toConversation(conversationId: string, event: string, payload: unknown) {
    this.server?.to(`conv:${conversationId}`).emit(event, payload);
  }
}
