import "server-only";
import { z } from "zod";
import { config } from "./config";
import { StoreApiError } from "./store-api";
import { verifySupportlySignature } from "./supportly-signature";

/**
 * Shared plumbing for the live-lookup endpoints Supportly calls (docs/live-lookup.md):
 * signature check, JSON answers with `Cache-Control: no-store`, and errors as
 * `{ error: { message } }`. Server-to-server: no shopper cookie, no Origin check.
 */
export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function fail(status: number, message: string): Response {
  return json({ error: { message } }, status);
}

export const email = z.email().max(320).transform((v) => v.trim().toLowerCase());
export const orderNumber = z.string().trim().min(1).max(40);

/**
 * Reads the raw body (before any parsing, so the signature covers the exact bytes) and checks
 * the request came from Supportly. Returns the body text, or a Response to send back as is.
 */
export async function authenticate(request: Request): Promise<{ body: string } | Response> {
  if (!config.lookupSecret) {
    return fail(503, "Live lookup is not set up: SUPPORTLY_LOOKUP_SECRET is empty (Integrations → Live order lookup).");
  }
  const body = await request.text();
  const url = new URL(request.url);
  const problem = verifySupportlySignature({
    secret: config.lookupSecret,
    timestamp: request.headers.get("supportly-timestamp"),
    signature: request.headers.get("supportly-signature"),
    method: request.method,
    pathWithQuery: url.pathname + url.search,
    body,
  });
  return problem ? fail(401, problem) : { body };
}

/** Parses a JSON body against a schema; a 400 Response when it doesn't fit. */
export function parseBody<S extends z.ZodType>(raw: string, schema: S): z.output<S> | Response {
  let data: unknown;
  try {
    data = JSON.parse(raw || "{}");
  } catch {
    return fail(400, "The body is not valid JSON.");
  }
  const result = schema.safeParse(data);
  return result.success ? result.data : fail(400, result.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
}

/** Store API errors keep their status and message; anything else is a 500. */
export function fromError(error: unknown): Response {
  if (error instanceof StoreApiError) {
    const status = error.status === 401 || error.status === 503 ? 503 : error.status;
    return fail(status, status === 503 ? "The store's order system is unavailable." : error.message);
  }
  console.error("[live-lookup]", error);
  return fail(500, "Something went wrong.");
}
