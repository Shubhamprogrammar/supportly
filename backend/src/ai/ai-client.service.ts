import { AppException } from '../http/errors.js';
import { config } from '../config.js';
import { createLogger } from '../http/logger.js';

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
export function createAiClient() {
  const logger = createLogger('AiClient');
  const base = config().AI_SERVICE_URL.replace(/\/$/, '');

  function storeHeaders(storeId: string): Record<string, string> {
    return { 'X-Internal-Key': config().AI_SERVICE_KEY, 'X-Store-Id': storeId };
  }

  function shopperHeaders(s: AiShopper): Record<string, string> {
    const headers: Record<string, string> = {
      ...storeHeaders(s.storeId),
      'X-Customer-Id': s.customerId,
      'X-Customer-Verified': s.verified ? 'true' : 'false',
    };
    if (s.name) headers['X-Customer-Name'] = encodeURIComponent(s.name.slice(0, 100));
    return headers;
  }

  /** The WebSocket URL and handshake headers for a voice session (proxied by the widget gateway). */
  function voiceSocket(s: AiShopper, conversationId: string | null) {
    const url = `${base.replace(/^http/, 'ws')}/ws/voice/${conversationId ?? 'new'}`;
    return { url, headers: shopperHeaders(s) };
  }

  async function request<T>(
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: unknown,
    timeoutMs = config().AI_TIMEOUT_MS,
  ): Promise<T> {
    const isForm = body instanceof FormData;
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, {
        method,
        headers: { ...headers, ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}) },
        body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      logger.warn(`AI service unreachable (${method} ${path}): ${(error as Error).message}`);
      throw new AppException(503, 'ai_unavailable', 'The AI service is unavailable.');
    }
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    const data = text ? JSON.parse(text) : undefined;
    if (!response.ok) {
      const error = data?.error ?? {};
      const status = response.status >= 500 ? 502 : response.status;
      if (response.status >= 500) logger.warn(`AI service ${response.status} on ${method} ${path}`);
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

  async function createConversation(s: AiShopper): Promise<string> {
    const body = await request<{ id: string }>('POST', '/conversations', shopperHeaders(s), {});
    return body.id;
  }

  async function deleteConversation(s: AiShopper, conversationId: string): Promise<void> {
    await request('DELETE', `/conversations/${conversationId}`, shopperHeaders(s)).catch(() => undefined);
  }

  function appendMessages(
    s: AiShopper,
    conversationId: string,
    messages: Array<{ role: 'user' | 'assistant'; author: 'customer' | 'agent' | 'system'; content: string }>,
  ) {
    return request('POST', `/conversations/${conversationId}/messages`, shopperHeaders(s), { messages });
  }

  /**
   * Streams one AI turn (Server-Sent Events from Python's /chat/stream), parsed.
   * Errors before the stream starts are thrown; once streaming, they arrive as an
   * `error` event.
   */
  async function* chatStream(
    s: AiShopper,
    conversationId: string,
    message: string,
    signal?: AbortSignal,
  ): AsyncGenerator<AiStreamEvent> {
    let response: Response;
    try {
      response = await fetch(`${base}/chat/stream`, {
        method: 'POST',
        headers: { ...shopperHeaders(s), 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({ conversation_id: conversationId, message }),
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(config().AI_TIMEOUT_MS * 2)])
          : AbortSignal.timeout(config().AI_TIMEOUT_MS * 2),
      });
    } catch {
      throw new AppException(503, 'ai_unavailable', 'The AI service is unavailable.');
    }
    if (!response.ok || !response.body) {
      const data = await response.json().catch(() => ({}));
      throw new AppException(
        response.status >= 500 ? 502 : response.status,
        data?.error?.code ?? 'ai_error',
        data?.error?.message ?? 'The AI service could not reply.',
      );
    }
    yield* parseSse(response.body);
  }

  // --- confirmations, handoff, assist ---------------------------------------------------

  function decideConfirmation(s: AiShopper, confirmationId: string, decision: 'approve' | 'reject') {
    return request<{ status: string; output: Record<string, unknown> | null; tool_name: string }>(
      'POST',
      `/tools/confirmations/${confirmationId}/${decision}`,
      shopperHeaders(s),
    );
  }

  function handoff(s: AiShopper, conversationId: string, reason: string, requestedBy: 'customer' | 'rule', priority = 'normal') {
    return request<{ ticketId: string; ticketNumber: number }>('POST', '/assist/handoff', shopperHeaders(s), {
      conversation_id: conversationId,
      reason,
      priority,
      requested_by: requestedBy,
    });
  }

  function summary(s: AiShopper, conversationId: string, reason?: string) {
    return request<Record<string, unknown>>('POST', '/assist/summary', shopperHeaders(s), {
      conversation_id: conversationId,
      ...(reason ? { reason } : {}),
    });
  }

  function suggestReply(s: AiShopper, conversationId: string, note?: string) {
    return request<{ reply: string }>('POST', '/assist/suggest-reply', shopperHeaders(s), {
      conversation_id: conversationId,
      ...(note ? { note } : {}),
    });
  }

  // --- memories (shown to agents in the customer panel) ---------------------------------

  async function memories(s: AiShopper): Promise<Array<{ id: string; content: string; category: string; created_at: string }>> {
    const page = await request<{ items: any[] }>('GET', '/memories?limit=50', shopperHeaders(s)); // eslint-disable-line @typescript-eslint/no-explicit-any
    return page.items;
  }

  function deleteMemory(s: AiShopper, memoryId: string) {
    return request('DELETE', `/memories/${memoryId}`, shopperHeaders(s));
  }

  // --- knowledge base -------------------------------------------------------------------

  function listDocuments(storeId: string) {
    return request<KnowledgeDocument[]>('GET', '/knowledge/documents', storeHeaders(storeId));
  }

  function getDocument(storeId: string, id: string) {
    return request<KnowledgeDocument>('GET', `/knowledge/documents/${id}`, storeHeaders(storeId));
  }

  function uploadDocument(storeId: string, file: { buffer: Buffer; originalname: string; mimetype: string }, title?: string) {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }), file.originalname);
    if (title) form.append('title', title);
    return request<KnowledgeDocument>('POST', '/knowledge/documents/file', storeHeaders(storeId), form);
  }

  function addUrl(storeId: string, url: string, title?: string) {
    return request<KnowledgeDocument>('POST', '/knowledge/documents/url', storeHeaders(storeId), {
      url,
      ...(title ? { title } : {}),
    });
  }

  function addText(storeId: string, title: string, text: string) {
    return request<KnowledgeDocument>('POST', '/knowledge/documents/text', storeHeaders(storeId), {
      title,
      text,
    });
  }

  function reindex(storeId: string, id: string) {
    return request<KnowledgeDocument>('POST', `/knowledge/documents/${id}/reindex`, storeHeaders(storeId));
  }

  function deleteDocument(storeId: string, id: string) {
    return request('DELETE', `/knowledge/documents/${id}`, storeHeaders(storeId));
  }

  function searchKnowledge(storeId: string, query: string, limit = 5) {
    return request<{ results: unknown[] }>('POST', '/knowledge/search', storeHeaders(storeId), {
      query,
      limit,
    });
  }

  function deleteStoreKnowledge(storeId: string) {
    return request('DELETE', '/knowledge/store', storeHeaders(storeId)).catch(() => undefined);
  }

  async function health(): Promise<boolean> {
    try {
      const response = await fetch(`${base}/health`, { signal: AbortSignal.timeout(3000) });
      return response.ok;
    } catch {
      return false;
    }
  }

  return { storeHeaders, shopperHeaders, voiceSocket, createConversation, deleteConversation, appendMessages, chatStream, decideConfirmation, handoff, summary, suggestReply, memories, deleteMemory, listDocuments, getDocument, uploadDocument, addUrl, addText, reindex, deleteDocument, searchKnowledge, deleteStoreKnowledge, health };
}

export type AiClient = ReturnType<typeof createAiClient>;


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
