import { z } from "zod";
import { passwordField, resetPassword, tokenField } from "@/lib/accounts";
import { isSameOrigin, seeOther, withQuery } from "@/lib/http";
import { signIn } from "@/lib/session";

const schema = z
  .object({ token: tokenField, password: passwordField, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { message: "The passwords don't match" });

/** POST /account/set-password: the form behind a reset link. Sets the password and signs in. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
  const form = Object.fromEntries(await request.formData());
  const token = typeof form.token === "string" ? form.token : undefined;

  const parsed = schema.safeParse(form);
  if (!parsed.success) {
    return seeOther(request, withQuery("/account/reset-password", { token, error: "invalid", message: parsed.error.issues[0]?.message }));
  }

  try {
    const shopper = await resetPassword(parsed.data.token, parsed.data.password);
    if (!shopper) return seeOther(request, withQuery("/account/reset-password", { error: "expired" }));
    const response = seeOther(request, withQuery("/account", { notice: "password_changed" }));
    signIn(response, shopper);
    return response;
  } catch (error) {
    console.error("[set-password] failed", error);
    return seeOther(request, withQuery("/account/reset-password", { token, error: "failed" }));
  }
}
