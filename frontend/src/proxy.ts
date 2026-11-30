import { type NextRequest, NextResponse } from "next/server";

const BACKEND_URL = process.env.BACKEND_URL ?? "http://localhost:4000";
const TTL_MS = 60_000;
const cache = new Map<string, { at: number; ancestors: string }>();

/**
 * The widget page may only be framed by the store's allowed domains
 * (dashboard → Chat widget → Allowed domains). Browsers enforce this through
 * Content-Security-Policy frame-ancestors. With no domains configured, any site may
 * embed it (fine while setting up; set domains before going live).
 */
async function frameAncestors(key: string): Promise<string> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.ancestors;
  let ancestors = "'self'";
  try {
    const response = await fetch(`${BACKEND_URL}/v1/widget/config?key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(3000) });
    if (response.ok) {
      const config = (await response.json()) as { allowedDomains?: string[] };
      const domains = (config.allowedDomains ?? []).filter((d) => /^(\*\.)?[a-z0-9.-]+(:\d+)?$/.test(d));
      ancestors = domains.length ? ["'self'", ...domains.flatMap((d) => [`https://${d}`, `http://${d}`])].join(" ") : "*";
    }
  } catch {
    // backend unreachable: keep the strict default
  }
  cache.set(key, { at: Date.now(), ancestors });
  return ancestors;
}

export async function proxy(request: NextRequest) {
  const key = request.nextUrl.pathname.split("/")[2];
  const response = NextResponse.next();
  if (key && key !== "loader.js") {
    response.headers.set("Content-Security-Policy", `frame-ancestors ${await frameAncestors(key)}`);
  }
  return response;
}

export const config = { matcher: "/widget/:key" };
