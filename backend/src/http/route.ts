import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { z } from 'zod';
import { BadRequestError } from './errors.js';

/**
 * Wraps a route handler that returns its response body:
 * - the value is sent as JSON, with `status` (default: 201 for POST, 200 otherwise)
 * - `undefined` (or status 204) sends an empty body
 * - a handler that wrote the response itself (a stream) is left alone
 * - a thrown error goes to the error handler
 */
export function handle(fn: (req: Request, res: Response) => unknown, status?: number): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await fn(req, res);
      if (res.headersSent || res.writableEnded) return;
      const code = status ?? (req.method === 'POST' ? 201 : 200);
      if (result === undefined || code === 204) res.status(code).end();
      else res.status(code).json(result);
    } catch (error) {
      next(error);
    }
  };
}

/** Validates a value with a Zod schema; a failure is a 400 listing each problem. */
export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const messages = result.error.issues.map((issue) =>
    issue.path.length ? `${issue.path.map(String).join('.')}: ${issue.message}` : issue.message,
  );
  throw new BadRequestError(messages.join('; '));
}

/** The request body, validated. */
export function body<S extends z.ZodType>(req: Request, schema: S): z.output<S> {
  return parse(schema, req.body ?? {});
}

/** One route parameter, validated. */
export function param<S extends z.ZodType>(req: Request, name: string, schema: S): z.output<S> {
  return parse(schema, req.params[name]);
}

/** One query-string value, validated (`undefined` when absent). */
export function query<S extends z.ZodType>(req: Request, name: string, schema: S): z.output<S> {
  return parse(schema, req.query[name]);
}
