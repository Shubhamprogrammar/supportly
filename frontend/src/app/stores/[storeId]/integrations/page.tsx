"use client";

import { ShoppingBag } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useStore } from "@/components/session";
import { CopyButton } from "@/components/settings/common";
import { LiveLookupCard } from "@/components/settings/live-lookup-card";
import { StoreApiCard } from "@/components/settings/store-api-card";
import { Badge, Button, Card, ErrorNote, Field, Input, PageHeader, Spinner } from "@/components/ui";
import { api } from "@/lib/api";
import { date } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";

type Status =
  | { connected: false }
  | { connected: true; shopDomain: string; status: "connected" | "error"; lastSyncAt: string | null; lastError: string | null; webhookUrl: string };

export default function IntegrationsPage() {
  const { store } = useStore();
  const owner = store.role === "owner";
  const path = `/stores/${store.id}/integrations/shopify`;
  const { data, error, reload } = useApi<Status>(path);
  const [form, setForm] = useState({ shopDomain: "", accessToken: "", webhookSecret: "" });
  const [result, setResult] = useState<{ products: number; orders: number } | null>(null);
  // Rendered only in the browser (after the session loads), so window is available.
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const action = useAction();

  async function connect(e: FormEvent) {
    e.preventDefault();
    const r = await action.run(() =>
      api<{ products: number; orders: number }>(path, { body: { ...form, webhookSecret: form.webhookSecret || undefined } }),
    );
    await reload();
    if (r) { setResult(r); setForm({ shopDomain: "", accessToken: "", webhookSecret: "" }); }
  }

  async function sync() {
    const r = await action.run(() => api<{ products: number; orders: number }>(`${path}/sync`, { method: "POST" }));
    await reload();
    if (r) setResult(r);
  }

  return (
    <div className="p-6 lg:p-8">
      <PageHeader title="Integrations" description="Bring your products and orders in automatically." />
      <div className="max-w-3xl space-y-6">
        <StoreApiCard storeId={store.id} owner={owner} />
        <LiveLookupCard storeId={store.id} owner={owner} />
        <Card title={<span className="flex items-center gap-2"><ShoppingBag className="size-4 text-emerald-600" /> Shopify</span>} description="Products and orders sync from your Shopify store; webhooks keep them up to date.">
          <ErrorNote error={error ?? action.error} className="mb-4" />
          {!data ? (
            !error && <Spinner />
          ) : data.connected ? (
            <div className="space-y-4 text-sm">
              <dl className="grid grid-cols-[8rem_1fr] gap-y-2">
                <dt className="text-slate-500">Shop</dt><dd className="font-medium">{data.shopDomain}</dd>
                <dt className="text-slate-500">Status</dt><dd><Badge color={data.status === "connected" ? "green" : "red"}>{data.status}</Badge></dd>
                <dt className="text-slate-500">Last sync</dt><dd>{date(data.lastSyncAt, true)}</dd>
                {data.lastError && (<><dt className="text-slate-500">Last error</dt><dd className="text-red-600">{data.lastError}</dd></>)}
              </dl>
              <Field label="Webhook URL" hint="In Shopify admin → Settings → Notifications → Webhooks, add this for order and product create/update events (JSON).">
                <div className="flex gap-2">
                  <Input readOnly value={`${origin}${data.webhookUrl}`} className="font-mono text-xs" />
                  <CopyButton text={`${origin}${data.webhookUrl}`} />
                </div>
              </Field>
              {result && <p className="text-emerald-700">Synced {result.products} products and {result.orders} orders.</p>}
              <div className="flex gap-2">
                <Button busy={action.busy} onClick={sync}>Sync now</Button>
                {owner && (
                  <Button variant="secondary" onClick={() => confirm("Disconnect Shopify? Imported products and orders stay.") && action.run(async () => { await api(path, { method: "DELETE" }); await reload(); })}>
                    Disconnect
                  </Button>
                )}
              </div>
            </div>
          ) : owner ? (
            <form onSubmit={connect} className="space-y-4">
              <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
                <li>In Shopify admin, go to Settings → Apps and sales channels → Develop apps, and create an app.</li>
                <li>Give it the <code>read_products</code> and <code>read_orders</code> Admin API scopes, then install it.</li>
                <li>Copy the Admin API access token and paste it below.</li>
              </ol>
              <Field label="Shop domain">
                <Input required pattern="[a-z0-9][a-z0-9-]*\.myshopify\.com" value={form.shopDomain} onChange={(e) => setForm({ ...form, shopDomain: e.target.value.trim().toLowerCase() })} placeholder="your-shop.myshopify.com" />
              </Field>
              <Field label="Admin API access token" hint="Stored encrypted.">
                <Input required type="password" autoComplete="off" value={form.accessToken} onChange={(e) => setForm({ ...form, accessToken: e.target.value })} placeholder="shpat_…" />
              </Field>
              <Field label="Webhook signing secret (optional)" hint="Needed for live updates. Shown in Shopify's webhook settings.">
                <Input type="password" autoComplete="off" value={form.webhookSecret} onChange={(e) => setForm({ ...form, webhookSecret: e.target.value })} />
              </Field>
              <Button type="submit" busy={action.busy}>Connect and sync</Button>
            </form>
          ) : (
            <p className="text-sm text-slate-500">Not connected. The store owner can connect Shopify.</p>
          )}
        </Card>
      </div>
    </div>
  );
}
