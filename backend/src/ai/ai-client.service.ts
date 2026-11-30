import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { AppException } from '../common/http-error.filter.js';
import { config } from '../config.js';

/** Who an AI call is for. Sent as headers; Python creates the shopper on first sight. */
export interface AiShopper {
  storeId: string;
  customerId: string;
  verified: boolean;
  name?: string | null;
}

export interface AiStreamEvent {
  event: 'start' | 'delta' | 'tool_started' | 'tool' | 'done' | 'error';
  data: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

export interface AiToolAction {
  execution_id: string;
  tool: string;
  status: string;
  error_code: string | null;
  confirmation: { confirmation_id: string; summary: string; expires_at: string } | null;
  display: Record<string, unknown> | null;
}

/**
 * Client for the Python AI service (private; only this backend calls it).
 *
 * Every call carries AI_SERVICE_KEY plus the store (and, for shopper calls, the
 * customer). Python's errors come back as `{ error: { code, message } }` and are
 * re-thrown here with the same code, so the browser sees a meaningful error.
 */
@Injectable()
export class AiClient {
  private readonly logger = new Logger(AiClient.name);
  private readonly base = config().AI_SERVICE_URL.replace(/\/$/, '');

  storeHeaders(storeId: string): Record<string, string> {
    return { 'X-Internal-Key': config().AI_SERVICE_KEY, 'X-Store-Id': storeId };
  }

  shopperHeaders(s: AiShopper): Record<string, string> {
    const headers: Record<string, string> = {
      ...this.storeHeaders(s.storeId),
      'X-Customer-Id': s.customerId,
      'X-Customer-Verified': s.verified ? 'true' : 'false',
    };
    if (s.name) headers['X-Customer-Name'] = encodeURIComponent(s.name.slice(0, 100));
    return headers;
  }

  /** The WebSocket URL and handshake headers for a voice session (proxied by the widget gateway). */
  voiceSocket(s: AiShopper, conversationId: string | null) {
    const url = `${this.base.replace(/^http/, 'ws')}/ws/voice/${conversationId ?? 'new'}`;
    return { url, headers: this.shopperHeaders(s) };
  }

  private async request<T>(
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: unknown,
    timeoutMs = config().AI_TIMEOUT_MS,
  ): Promise<T> {
    const isForm = body instanceof FormData;
    let response: Response;
    try {
      response = await fetch(`${this.base}${path}`, {
        method,
        headers: { ...headers, ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}) },
        body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      this.logger.warn(`AI service unreachable (${method} ${path}): ${(error as Error).message}`);
      throw new AppException(HttpStatus.SERVICE_UNAVAILABLE, 'ai_unavailable', 'The AI service is unavailable.');
    }
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    const data = text ? JSON.parse(text) : undefined;
    if (!response.ok) {
      const error = data?.error ?? {};
      const status = response.status >= 500 ? HttpStatus.BAD_GATEWAY : response.status;
      if (response.status >= 500) this.logger.warn(`AI service ${response.status} on ${method} ${path}`);
      throw new AppException(
        status,
        error.code ?? 'ai_error',
        error.message ?? 'The AI service could not complete the request.',
        error.details,
      );
    }
    return data as T;
  }

  // --- conversations ------------------------------------------------------------------

  async createConversation(s: AiShopper): Promise<string> {
    const body = await this.request<{ id: string }>('POST', '/conversations', this.shopperHeaders(s), {});
    return body.id;
  }

  async deleteConversation(s: AiShopper, conversationId: string): Promise<void> {
    await this.request('DELETE', `/conversations/${conversationId}`, this.shopperHeaders(s)).catch(() => undefined);
  }

  appendMessages(
    s: AiShopper,
    conversationId: string,
    messages: Array<{ role: 'user' | 'assistant'; author: 'customer' | 'agent' | 'system'; content: string }>,
  ) {
    return this.request('POST', `/conversations/${conversationId}/messages`, this.shopperHeaders(s), { messages });
  }

  /**
   * Streams one AI turn (Server-Sent Events from Python's /chat/stream), parsed.
   * Errors before the stream starts are thrown; once streaming, they arrive as an
   * `error` event.
   */
  async *chatStream(
    s: AiShopper,
    conversationId: string,
    message: string,
    signal?: AbortSignal,
  ): AsyncGenerator<AiStreamEvent> {
    let response: Response;
    try {
      response = await fetch(`${this.base}/chat/stream`, {
        method: 'POST',
        headers: { ...this.shopperHeaders(s), 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({ conversation_id: conversationId, message }),
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(config().AI_TIMEOUT_MS * 2)])
          : AbortSignal.timeout(config().AI_TIMEOUT_MS * 2),
      });
    } catch {
      throw new AppException(HttpStatus.SERVICE_UNAVAILABLE, 'ai_unavailable', 'The AI service is unavailable.');
    }
    if (!response.ok || !response.body) {
      const data = await response.json().catch(() => ({}));
      throw new AppException(
        response.status >= 500 ? HttpStatus.BAD_GATEWAY : response.status,
        data?.error?.code ?? 'ai_error',
        data?.error?.message ?? 'The AI service could not reply.',
      );
    }
    yield* parseSse(response.body);
  }

  // --- confirmations, handoff, assist ---------------------------------------------------

  decideConfirmation(s: AiShopper, confirmationId: string, decision: 'approve' | 'reject') {
    return this.request<{ status: string; output: Record<string, unknown> | null; tool_name: string }>(
      'POST',
      `/tools/confirmations/${confirmationId}/${decision}`,
      this.shopperHeaders(s),
    );
  }

  handoff(s: AiShopper, conversationId: string, reason: string, requestedBy: 'customer' | 'rule', priority = 'normal') {
    return this.request<{ ticketId: string; ticketNumber: number }>('POST', '/assist/handoff', this.shopperHeaders(s), {
      conversation_id: conversationId,
      reason,
      priority,
      requested_by: requestedBy,
    });
  }

  summary(s: AiShopper, conversationId: string, reason?: string) {
    return this.request<Record<string, unknown>>('POST', '/assist/summary', this.shopperHeaders(s), {
      conversation_id: conversationId,
      ...(reason ? { reason } : {}),
    });
  }

  suggestReply(s: AiShopper, conversationId: string, note?: string) {
    return this.request<{ reply: string }>('POST', '/assist/suggest-reply', this.shopperHeaders(s), {
      conversation_id: conversationId,
      ...(note ? { note } : {}),
    });
  }

  // --- memories (shown to agents in the customer panel) ---------------------------------

  async memories(s: AiShopper): Promise<Array<{ id: string; content: string; category: string; created_at: string }>> {
    const page = await this.request<{ items: any[] }>('GET', '/memories?limit=50', this.shopperHeaders(s)); // eslint-disable-line @typescript-eslint/no-explicit-any
    return page.items;
  }

  deleteMemory(s: AiShopper, memoryId: string) {
    return this.request('DELETE', `/memories/${memoryId}`, this.shopperHeaders(s));
  }

  // --- knowledge base -------------------------------------------------------------------

  listDocuments(storeId: string) {
    return this.request<KnowledgeDocument[]>('GET', '/knowledge/documents', this.storeHeaders(storeId));
  }

  getDocument(storeId: string, id: string) {
    return this.request<KnowledgeDocument>('GET', `/knowledge/documents/${id}`, this.storeHeaders(storeId));
  }

  uploadDocument(storeId: string, file: { buffer: Buffer; originalname: string; mimetype: string }, title?: string) {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }), file.originalname);
    if (title) form.append('title', title);
    return this.request<KnowledgeDocument>('POST', '/knowledge/documents/file', this.storeHeaders(storeId), form);
  }

  addUrl(storeId: string, url: string, title?: string) {
    return this.request<KnowledgeDocument>('POST', '/knowledge/documents/url', this.storeHeaders(storeId), {
      url,
      ...(title ? { title } : {}),
    });
  }

  addText(storeId: string, title: string, text: string) {
    return this.request<KnowledgeDocument>('POST', '/knowledge/documents/text', this.storeHeaders(storeId), {
      title,
      text,
    });
  }

  reindex(storeId: string, id: string) {
    return this.request<KnowledgeDocument>('POST', `/knowledge/documents/${id}/reindex`, this.storeHeaders(storeId));
  }

  deleteDocument(storeId: string, id: string) {
    return this.request('DELETE', `/knowledge/documents/${id}`, this.storeHeaders(storeId));
  }

  searchKnowledge(storeId: string, query: string, limit = 5) {
    return this.request<{ results: unknown[] }>('POST', '/knowledge/search', this.storeHeaders(storeId), {
      query,
      limit,
    });
  }

  deleteStoreKnowledge(storeId: string) {
    return this.request('DELETE', '/knowledge/store', this.storeHeaders(storeId)).catch(() => undefined);
  }

  async health(): Promise<boolean> {
    try {
      const response = await fetch(`${this.base}/health`, { signal: AbortSignal.timeout(3000) });
      return response.ok;
    } catch {
      return false;
    }
  }
}

export interface KnowledgeDocument {
  id: string;
  title: string;
  source_type: 'file' | 'url' | 'text';
  source_ref: string | null;
  status: 'processing' | 'ready' | 'failed';
  error: string | null;
  chunk_count: number;
  char_count: number;
  times_used: number;
  created_at: string;
  updated_at: string;
}

/** Parses a text/event-stream body into { event, data } pairs (data is JSON). */
export async function* parseSse(body: ReadableStream<Uint8Array>): AsyncGenerator<AiStreamEvent> {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, '\n');
    let boundary: number;
    while ((boundary = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      let event = 'message';
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (!data.length) continue;
      try {
        yield { event: event as AiStreamEvent['event'], data: JSON.parse(data.join('\n')) };
      } catch {
        // not JSON (comments, keep-alives): ignore
      }
    }
  }
}
