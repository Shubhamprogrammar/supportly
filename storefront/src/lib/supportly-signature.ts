import { createHmac, timingSafeEqual } from "node:crypto";

/** How far a request's timestamp may be from now (docs/live-lookup.md). */
export const MAX_SKEW_SECONDS = 300;

/**
 * Checks a live-lookup request from Supportly:
 * `Supportly-Signature: v1=<hex HMAC-SHA256(secret, "<ts>.<METHOD>.<path with query>.<raw body>")>`
 * with `Supportly-Timestamp` within 5 minutes. Returns why it failed, or null when it's genuine.
 */
export function verifySupportlySignature(input: {
  secret: string;
  timestamp: string | null;
  signature: string | null;
  method: string;
  pathWithQuery: string;
  body: string;
  nowSeconds?: number;
}): string | null {
  const { secret, timestamp, signature, method, pathWithQuery, body } = input;
  if (!timestamp || !signature) return "Missing Supportly-Timestamp or Supportly-Signature.";
  if (!/^\d{1,12}$/.test(timestamp)) return "Invalid Supportly-Timestamp.";
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > MAX_SKEW_SECONDS) return "The request is too old or from the future.";
  const expected = createHmac("sha256", secret).update(`${timestamp}.${method.toUpperCase()}.${pathWithQuery}.${body}`).digest("hex");
  const given = signature
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.startsWith("v1="))
    .map((part) => part.slice(3));
  const a = Buffer.from(expected, "utf8");
  const ok = given.some((hex) => {
    const b = Buffer.from(hex, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  });
  return ok ? null : "The signature doesn't match.";
}

/** The signature header for a request (used by tests and to document the scheme). */
export function signSupportlyRequest(secret: string, timestamp: number, method: string, pathWithQuery: string, body = ""): string {
  return `v1=${createHmac("sha256", secret).update(`${timestamp}.${method.toUpperCase()}.${pathWithQuery}.${body}`).digest("hex")}`;
}
