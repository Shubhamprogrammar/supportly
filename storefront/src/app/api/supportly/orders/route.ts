import { z } from "zod";
import { storeApi } from "@/lib/store-api";
import { authenticate, email, fail, fromError, json } from "@/lib/supportly-lookup";

const query = z.object({ email, limit: z.coerce.number().int().min(1).max(20).default(5) });

/**
 * GET /api/supportly/orders?email=&limit= — a verified shopper's orders, newest first
 * (Supportly's live order lookup, docs/live-lookup.md).
 *
 * This demo shop has no database of its own, so it reads its orders from the Store API.
 * A real store would read its own order database here.
 */
export async function GET(request: Request) {
  const auth = await authenticate(request);
  if (auth instanceof Response) return auth;
  const params = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!params.success) return fail(400, "email is required (and limit must be 1–20).");
  try {
    const orders = await storeApi.orders(params.data.email);
    return json({ items: orders.slice(0, params.data.limit) });
  } catch (error) {
    return fromError(error);
  }
}
