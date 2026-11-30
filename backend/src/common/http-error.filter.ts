import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Response } from 'express';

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
 * Every error answers `{ "error": { "code", "message", "details"? } }`.
 * Throw `AppException` for a specific code; Nest's exceptions get a code from their status.
 */
@Catch()
export class HttpErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpErrorFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    if (host.getType() !== 'http') throw exception;
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return; // a stream already started; nothing more to send
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse() as
        | string
        | { message?: string | string[]; code?: string; errorCode?: string; details?: unknown; issues?: unknown };
      const message =
        typeof body === 'string' ? body : [body.message ?? exception.message].flat().join('; ');
      const code =
        (typeof body === 'object' && (body.code ?? body.errorCode)) || CODES[status] || 'error';
      const details = typeof body === 'object' ? (body.details ?? body.issues) : undefined;
      res.status(status).json({ error: { code, message, ...(details ? { details } : {}) } });
      return;
    }
    this.logger.error(exception instanceof Error ? exception.stack : exception);
    res
      .status(HttpStatus.INTERNAL_SERVER_ERROR)
      .json({ error: { code: 'internal_error', message: 'Something went wrong.' } });
  }
}

/** An HTTP error with a machine-readable code, e.g. `new AppException(403, 'verification_required', '...')`. */
export class AppException extends HttpException {
  constructor(status: number, code: string, message: string, details?: unknown) {
    super({ code, message, details }, status);
  }
}
