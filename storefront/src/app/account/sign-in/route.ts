import { z } from "zod";
import { authenticate, emailField } from "@/lib/accounts";
import { isSameOrigin, safeNext, seeOther, withQuery } from "@/lib/http";
import { allow, clientIp } from "@/lib/rate-limit";
import { signIn } from "@/lib/session";

const schema = z.object({
  email: emailField,
  password: z.string().min(1).max(128),
  next: z.string().max(200).optional(),
});

const FIFTEEN_MINUTES = 15 * 60_000;

/** POST /account/sign-in: email + password. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
  const form = Object.fromEntries(await request.formData());
  const next = typeof form.next === "string" ? form.next : undefined;
  const back = (error: string) => seeOther(request, withQuery("/account", { error, next }));

  const parsed = schema.safeParse(form);
  if (!parsed.success) return back("invalid");
  const { email, password } = parsed.data;
  if (!allow(`sign-in:ip:${clientIp(request)}`, 30, FIFTEEN_MINUTES) || !allow(`sign-in:email:${email}`, 10, FIFTEEN_MINUTES)) {
    return back("too_many");
  }

  try {
    const shopper = await authenticate(email, password);
    if (!shopper) return back("wrong");
    const response = seeOther(request, safeNext(next));
    signIn(response, shopper);
    return response;
  } catch (error) {
    console.error("[sign-in] failed", error);
    return back("failed");
  }
}
