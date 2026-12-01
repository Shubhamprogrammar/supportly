import "server-only";

/**
 * The widget key is public (it's written into every page), so only a `pk_` key is accepted.
 * Anything else, above all the secret `sk_` Store API key pasted by mistake, is ignored, and
 * the key from the Store API is used instead.
 */
function publicWidgetKey(value: string | undefined): string {
  const key = value?.trim() ?? "";
  if (!key) return "";
  if (/^pk_[\w-]+$/.test(key)) return key;
  console.warn(
    "[storefront] SUPPORTLY_WIDGET_KEY must be the public widget key (pk_...); ignoring it." +
      (key.startsWith("sk_") ? " It looks like the secret Store API key: never put that in a page. Rotate it if it was served." : ""),
  );
  return "";
}

/** Server-side settings (storefront/.env.local). Only the public widget key reaches the browser. */
export const config = {
  apiUrl: (process.env.SUPPORTLY_API_URL ?? "http://localhost:4000").replace(/\/$/, ""),
  storeApiKey: process.env.SUPPORTLY_STORE_API_KEY ?? "",
  appUrl: (process.env.SUPPORTLY_APP_URL ?? "http://localhost:3000").replace(/\/$/, ""),
  widgetKey: publicWidgetKey(process.env.SUPPORTLY_WIDGET_KEY),
  identitySecret: process.env.SUPPORTLY_IDENTITY_SECRET ?? "",
  sessionSecret: process.env.SESSION_SECRET ?? "",
  /** Checks that live order lookups really come from Supportly (docs/live-lookup.md). */
  lookupSecret: process.env.SUPPORTLY_LOOKUP_SECRET ?? "",
  /** The storefront's own database: shopper accounts (email + password). */
  databaseUrl: process.env.DATABASE_URL ?? "",
  /** SMTP for account emails (verify email, reset password), e.g. smtps://user:pass@smtp.example.com:465. Unset: emails are logged. */
  smtpUrl: process.env.SMTP_URL ?? "",
  emailFrom: process.env.EMAIL_FROM ?? "Demo Shoes <no-reply@localhost>",
  /** This site's public address, for links in emails. Unset: taken from the request. */
  siteUrl: (process.env.SITE_URL ?? "").replace(/\/$/, ""),
};
