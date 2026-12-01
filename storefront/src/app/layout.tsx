import type { Metadata } from "next";
import { cookies } from "next/headers";
import { ApiErrorNotice } from "@/components/api-error";
import { CartProvider } from "@/components/cart";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { config } from "@/lib/config";
import { scriptJson, widgetIdentity } from "@/lib/identity";
import { currentShopper, RESET_COOKIE } from "@/lib/session";
import { getStore } from "@/lib/store";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const name = await getStore().then((s) => s.name, () => "Demo Shoes");
  return { title: { default: name, template: `%s · ${name}` }, description: `${name}: shoes for every road.` };
}

/**
 * Every page carries the Supportly chat widget. For a signed-in shopper, the server signs
 * their email (identity hash) first, so the widget treats them as verified and the AI can
 * answer about their orders at once. After sign-out it tells the widget to forget the chat.
 */
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [storeResult, shopper, jar] = await Promise.all([
    getStore().then((store) => ({ store }), (error: unknown) => ({ error })),
    currentShopper(),
    cookies(),
  ]);

  if ("error" in storeResult) {
    return (
      <html lang="en" className="h-full antialiased">
        <body className="min-h-full bg-stone-50 text-slate-900">
          <ApiErrorNotice error={storeResult.error} />
        </body>
      </html>
    );
  }

  const { store } = storeResult;
  const identity = shopper ? widgetIdentity(shopper) : null;
  const reset = !shopper ? jar.get(RESET_COOKIE)?.value : undefined;
  const widgetSettings = identity ? { identity } : reset ? { reset } : null;
  const widgetKey = config.widgetKey || store.widgetKey;

  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-stone-50 text-slate-900">
        <CartProvider>
          <Header storeName={store.name} shopper={shopper} />
          <main className="flex-1">{children}</main>
          <Footer storeName={store.name} supportEmail={store.supportEmail} />
        </CartProvider>
        {/* Supportly: identity (or reset) first, then the loader. */}
        {widgetSettings && <script dangerouslySetInnerHTML={{ __html: `window.SupportWidget = ${scriptJson(widgetSettings)};` }} />}
        {/* defer, not async: React moves async scripts into <head>; defer keeps this after the identity script. */}
        {widgetKey && <script src={`${config.appUrl}/widget/loader.js`} data-key={widgetKey} defer />}
      </body>
    </html>
  );
}
