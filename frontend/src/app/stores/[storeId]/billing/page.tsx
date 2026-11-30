"use client";

import { Check } from "lucide-react";
import { useStore } from "@/components/session";
import { UsageBar } from "@/components/settings/common";
import { Badge, Button, Card, cn, ErrorNote, PageHeader, Spinner } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import type { Plan } from "@/lib/types";

type Billing = {
  plan: Plan;
  usage: { conversationsThisMonth: number; limit: number };
  plans: Array<{ id: Plan; label: string; priceMonthly: number; conversations: number; seats: number }>;
  stripeConfigured: boolean;
};

export default function BillingPage() {
  const { store, reload: reloadStore } = useStore();
  const { data, error, reload } = useApi<Billing>(`/stores/${store.id}/billing`);
  const { busy, error: actionError, run } = useAction();
  const owner = store.role === "owner";

  async function choose(plan: Plan) {
    const r = await run(() => api<{ plan: Plan; url: string | null }>(`/stores/${store.id}/billing/checkout`, { body: { plan } }));
    if (!r) return;
    if (r.url) window.location.assign(r.url);
    else await Promise.all([reload(), reloadStore()]);
  }

  return (
    <div className="p-6 lg:p-8">
      <PageHeader title="Billing" description="Your plan and this month's usage." />
      <ErrorNote error={error ?? actionError} className="mb-4 max-w-3xl" />
      {!data ? (
        !error && <Spinner />
      ) : (
        <div className="max-w-4xl space-y-6">
          <Card title={<>Current plan <Badge color="indigo">{data.plan}</Badge></>}>
            <UsageBar used={data.usage.conversationsThisMonth} limit={data.usage.limit} />
            <p className="mt-3 text-xs text-slate-500">Test chats from the dashboard don&apos;t count. When the limit is reached, the widget asks shoppers to email you instead.</p>
          </Card>
          {!data.stripeConfigured && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">Stripe isn&apos;t configured, so plan changes apply instantly without payment (development mode).</p>
          )}
          <div className="grid gap-4 md:grid-cols-3">
            {data.plans.map((p) => {
              const current = p.id === data.plan;
              return (
                <div key={p.id} className={cn("flex flex-col rounded-lg bg-white p-5 shadow-sm ring-1", current ? "ring-2 ring-indigo-600" : "ring-slate-200")}>
                  <h3 className="font-semibold">{p.label}</h3>
                  <p className="mt-2 text-3xl font-semibold tracking-tight">
                    ${p.priceMonthly}
                    <span className="text-sm font-normal text-slate-500">/month</span>
                  </p>
                  <ul className="mt-4 flex-1 space-y-2 text-sm text-slate-600">
                    <li className="flex gap-2"><Check className="size-4 text-indigo-600" /> {p.conversations.toLocaleString()} AI conversations / month</li>
                    <li className="flex gap-2"><Check className="size-4 text-indigo-600" /> {p.seats} team seats</li>
                    <li className="flex gap-2"><Check className="size-4 text-indigo-600" /> Knowledge base, voice, handoff</li>
                  </ul>
                  <Button className="mt-5" variant={current ? "secondary" : "primary"} disabled={current || !owner} busy={busy} onClick={() => choose(p.id)}>
                    {current ? "Current plan" : `Switch to ${p.label}`}
                  </Button>
                </div>
              );
            })}
          </div>
          {!owner && <p className="text-sm text-slate-500">Only the store owner can change the plan.</p>}
        </div>
      )}
    </div>
  );
}
