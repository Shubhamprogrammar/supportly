import "server-only";
import { createHmac } from "node:crypto";
import { config } from "./config";
import type { Shopper } from "./session";

/**
 * What the chat widget needs to treat a signed-in shopper as verified:
 * hash = HMAC-SHA256(identitySecret, lowercase email), hex. Null when the secret isn't configured.
 */
export function widgetIdentity(shopper: Shopper): { email: string; name: string; hash: string } | null {
  if (!config.identitySecret) return null;
  const email = shopper.email.toLowerCase();
  return { email, name: shopper.name, hash: createHmac("sha256", config.identitySecret).update(email).digest("hex") };
}

/** JSON for an inline <script>: `<` escaped so a value can't close the script tag. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}
