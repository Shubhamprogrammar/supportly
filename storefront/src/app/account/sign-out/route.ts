import { isSameOrigin, seeOther } from "@/lib/http";
import { signOut } from "@/lib/session";

/** POST /account/sign-out: ends the session and tells the chat widget to forget this shopper. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
  const response = seeOther(request, "/");
  signOut(response);
  return response;
}
