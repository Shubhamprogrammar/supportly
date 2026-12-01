import { z } from "zod";
import { storeApi } from "@/lib/store-api";
import { authenticate, email, fail, fromError, json, orderNumber, parseBody } from "@/lib/supportly-lookup";

const schema = z.object({ email, reason: z.string().trim().min(1).max(500) });

/** POST /api/supportly/orders/{orderNumber}/cancel { email, reason } — the updated order, or 409 if it can't be cancelled. */
export async function POST(request: Request, { params }: { params: Promise<{ orderNumber: string }> }) {
  const auth = await authenticate(request);
  if (auth instanceof Response) return auth;
  const number = orderNumber.safeParse((await params).orderNumber);
  if (!number.success) return fail(400, "Invalid order number.");
  const input = parseBody(auth.body, schema);
  if (input instanceof Response) return input;
  try {
    return json(await storeApi.cancelOrder(number.data, input));
  } catch (error) {
    return fromError(error);
  }
}
