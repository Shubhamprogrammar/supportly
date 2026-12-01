import { z } from "zod";
import { emailField, nameField, passwordField, startSignUp } from "@/lib/accounts";
import { isSameOrigin, seeOther, withQuery } from "@/lib/http";
import { allow, clientIp } from "@/lib/rate-limit";

const schema = z.object({ name: nameField, email: emailField, password: passwordField });
const HOUR = 60 * 60_000;

/** POST /account/sign-up: emails a confirmation link; the account is created when it's opened. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
  const back = (error: string, message?: string) => seeOther(request, withQuery("/account/create", { error, message }));

  const parsed = schema.safeParse(Object.fromEntries(await request.formData()));
  if (!parsed.success) return back("invalid", parsed.error.issues[0]?.message);
  const input = parsed.data;
  if (!allow(`mail:ip:${clientIp(request)}`, 20, HOUR) || !allow(`mail:email:${input.email}`, 5, HOUR)) return back("too_many");

  try {
    await startSignUp(request, input);
  } catch (error) {
    console.error("[sign-up] failed", error);
    return back("failed");
  }
  // The same answer whether or not the email already has an account.
  return seeOther(request, withQuery("/account/check-email", { for: "sign_up" }));
}
