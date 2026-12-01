import { confirmSignUp, tokenField } from "@/lib/accounts";
import { isSameOrigin, seeOther, withQuery } from "@/lib/http";
import { signIn } from "@/lib/session";

/** POST /account/confirm-email: the button on the emailed link's page. Creates the account and signs in. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
  const token = tokenField.safeParse((await request.formData()).get("token"));
  if (!token.success) return seeOther(request, withQuery("/account/verify", { error: "invalid" }));

  try {
    const result = await confirmSignUp(token.data);
    if (!result.ok) return seeOther(request, withQuery(result.reason === "exists" ? "/account" : "/account/verify", { error: result.reason }));
    const response = seeOther(request, withQuery("/account", { notice: "welcome" }));
    signIn(response, result.shopper);
    return response;
  } catch (error) {
    console.error("[confirm-email] failed", error);
    return seeOther(request, withQuery("/account/verify", { token: token.data, error: "failed" }));
  }
}
