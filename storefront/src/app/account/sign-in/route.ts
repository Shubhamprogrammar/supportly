import { z } from "zod";
import { isSameOrigin, seeOther } from "@/lib/http";
import { signIn } from "@/lib/session";
import { orNull, storeApi } from "@/lib/store-api";

const schema = z.object({
  email: z.email().max(320).transform((v) => v.trim().toLowerCase()),
  orderNumber: z.string().trim().min(1).max(40).transform((v) => v.replace(/^#/, "")),
  next: z.string().max(200).optional(),
});

/** Only local paths ("/orders/1003"), never another site. */
const safeNext = (next: string | undefined) => (next && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/account");

/** POST /account/sign-in: email + one of that email's order numbers. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
  const parsed = schema.safeParse(Object.fromEntries(await request.formData()));
  if (!parsed.success) return seeOther(request, "/account?error=invalid");
  const { email, orderNumber, next } = parsed.data;
  try {
    const order = await orNull(storeApi.order(orderNumber, email));
    if (!order) return seeOther(request, `/account?error=not_found${next ? `&next=${encodeURIComponent(next)}` : ""}`);
  } catch (error) {
    console.error("[sign-in] order lookup failed", error);
    return seeOther(request, "/account?error=failed");
  }
  const response = seeOther(request, safeNext(next));
  signIn(response, { email, name: "" });
  return response;
}
