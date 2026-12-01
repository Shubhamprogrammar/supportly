import "server-only";
import { NextResponse } from "next/server";

/** The site's own origin as the browser sees it (proxies: X-Forwarded-Proto/Host). */
export function siteOrigin(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

/** CSRF defence for form POSTs: the browser's Origin must be this site. */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin) return origin === siteOrigin(request);
  return request.headers.get("sec-fetch-site") === "same-origin";
}

/** A 303 redirect (a full page load: the chat widget picks up the new identity). */
export function seeOther(request: Request, path: string): NextResponse {
  return NextResponse.redirect(new URL(path, siteOrigin(request)), 303);
}

/** Where to go after signing in: only local paths ("/orders/1003"), never another site. */
export function safeNext(next: unknown): string {
  return typeof next === "string" && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/account";
}

/** A local path with a query string (empty values left out). */
export function withQuery(path: string, params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) search.set(k, v);
  const text = search.toString();
  return text ? `${path}?${text}` : path;
}
