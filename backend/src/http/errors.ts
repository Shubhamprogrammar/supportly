import type { ErrorRequestHandler, RequestHandler } from 'express';
import { createLogger } from './logger.js';

const CODES: Record<number, string> = {
  400: 'bad_request',
  401: 'unauthenticated',
  402: 'payment_required',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'too_large',
  422: 'validation_error',
  429: 'rate_limited',
  502: 'upstream_error',
  503: 'unavailable',
};

/**
 * An HTTP error. The error handler answers `{ "error": { "code", "message", "details"? } }`;
 * without an explicit code, the code comes from the status (404 → `not_found`).
 */
export class HttpError extends Error {
  readonly code: string;

  constructor(
    readonly status: number,
    message: string,
    code?: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.code = code ?? CODES[status] ?? 'error';
  }
}

/** An HTTP error with a machine-readable code, e.g. `new AppException(403, 'verification_required', '...')`. */
export class AppException extends HttpError {
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(status, message, code, details);
  }
}

export class BadRequestError extends HttpError {
  constructor(message = 'Bad request.') {
    super(400, message);
  }
}

export class UnauthorizedError extends HttpError {
  constructor(message = 'Sign in to continue.') {
    super(401, message);
  }
}

export class ForbiddenError extends HttpError {
  constructor(message = 'You are not allowed to do this.') {
    super(403, message);
  }
}

export class NotFoundError extends HttpError {
  constructor(message = 'Not found.') {
    super(404, message);
  }
}

export class ConflictError extends HttpError {
  constructor(message = 'Conflict.') {
    super(409, message);
  }
}

const logger = createLogger('HttpError');

/** Unknown routes: the same error body as every other error. */
export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new NotFoundError(`Cannot ${req.method} ${req.path}`));
};

/** The last middleware: turns any thrown error into the JSON error body. */
export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
  if (res.headersSent) return; // a stream already started; nothing more to send
  if (error instanceof HttpError) {
    const { status, code, message, details } = error;
    res.status(status).json({ error: { code, message, ...(details !== undefined ? { details } : {}) } });
    return;
  }
  // Errors from Express's own middleware (bad JSON, body too large, multer limits).
  const status = (error as { status?: number; statusCode?: number }).status ?? (error as { statusCode?: number }).statusCode;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    const message =
      (error as { type?: string }).type === 'entity.parse.failed'
        ? 'The request body is not valid JSON.'
        : (error as Error).message || 'Bad request.';
    res.status(status).json({ error: { code: CODES[status] ?? 'error', message } });
    return;
  }
  if ((error as { code?: string }).code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: { code: 'too_large', message: 'The file is too large.' } });
    return;
  }
  logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  res.status(500).json({ error: { code: 'internal_error', message: 'Something went wrong.' } });
};
