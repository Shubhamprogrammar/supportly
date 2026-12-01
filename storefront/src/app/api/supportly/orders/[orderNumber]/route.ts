import { z } from "zod";
import { storeApi } from "@/lib/store-api";
import { authenticate, email, fail, fromError, json, orderNumber } from "@/lib/supportly-lookup";

/** GET /api/supportly/orders/{orderNumber}?email= — one order, only if placed with that email (else 404). */
export async function GET(request: Request, { params }: { params: Promise<{ orderNumber: string }> }) {
  const auth = await authenticate(request);
  if (auth instanceof Response) return auth;
  const number = orderNumber.safeParse((await params).orderNumber);
  const shopper = z.object({ email }).safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!number.success || !shopper.success) return fail(400, "An order number and email are required.");
  try {
    return json(await storeApi.order(number.data, shopper.data.email));
  } catch (error) {
    return fromError(error);
  }
}
