import { z } from "zod";
import { emailField, startPasswordReset } from "@/lib/accounts";
import { isSameOrigin, seeOther, withQuery } from "@/lib/http";
import { allow, clientIp } from "@/lib/rate-limit";

const HOUR = 60 * 60_000;

/** POST /account/request-reset: "forgot password". Emails a reset link if the account exists. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
  const back = (error: string) => seeOther(request, withQuery("/account/forgot-password", { error }));

  const email = z.object({ email: emailField }).safeParse(Object.fromEntries(await request.formData()));
  if (!email.success) return back("invalid");
  if (!allow(`mail:ip:${clientIp(request)}`, 20, HOUR) || !allow(`mail:email:${email.data.email}`, 5, HOUR)) return back("too_many");

  try {
    await startPasswordReset(request, email.data.email);
  } catch (error) {
    console.error("[request-reset] failed", error);
    return back("failed");
  }
  // The same answer whether or not the email has an account.
  return seeOther(request, withQuery("/account/check-email", { for: "reset" }));
}
