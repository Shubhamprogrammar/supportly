import { AlertCircle, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import { date, money } from "@/lib/format";
import { currentShopper } from "@/lib/session";
import { storeApi } from "@/lib/store-api";

export const metadata: Metadata = { title: "Your account" };

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

const ERRORS: Record<string, string> = {
  not_found: "We couldn't find that order for that email. Check both and try again.",
  invalid: "Enter your email and an order number.",
  failed: "We couldn't sign you in right now. Please try again.",
};

export default async function Account({ searchParams }: { searchParams: Promise<Search> }) {
  const [params, shopper] = await Promise.all([searchParams, currentShopper()]);
  const next = one(params.next);

  if (!shopper) {
    const error = ERRORS[one(params.error)];
    return (
      <div className="mx-auto max-w-md px-5 py-16">
        <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
        <p className="mt-2 text-sm text-slate-600">Enter your email and any order number from a past order. New here? Placing an order signs you in.</p>
        {error && (
          <p role="alert" className="mt-5 flex items-start gap-2 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800 ring-1 ring-rose-200">
            <AlertCircle className="mt-0.5 size-4 shrink-0" /> {error}
          </p>
        )}
        <form method="post" action="/account/sign-in" className="mt-6 space-y-4 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <input type="hidden" name="next" value={next} />
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Email</span>
            <input name="email" type="email" required autoComplete="email" className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-slate-900" />
          </label>
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Order number</span>
            <input name="orderNumber" required placeholder="e.g. 1003" className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-slate-900" />
          </label>
          <button type="submit" className="w-full rounded-full bg-slate-900 px-6 py-3 text-sm font-semibold text-white hover:bg-slate-700">Sign in</button>
        </form>
      </div>
    );
  }

  const orders = await storeApi.orders(shopper.email);
  return (
    <div className="mx-auto max-w-3xl px-5 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{shopper.name ? `Hi, ${shopper.name.split(" ")[0]}` : "Your account"}</h1>
          <p className="text-sm text-slate-500">{shopper.email}</p>
        </div>
        <form method="post" action="/account/sign-out">
          <button type="submit" className="rounded-full px-4 py-2 text-sm font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-white">Sign out</button>
        </form>
      </div>
      <h2 className="mt-10 font-semibold">Your orders</h2>
      {orders.length ? (
        <ul className="mt-4 divide-y divide-slate-100 rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
          {orders.map((o) => (
            <li key={o.orderNumber}>
              <Link href={`/orders/${encodeURIComponent(o.orderNumber)}`} className="flex items-center gap-4 px-5 py-4 hover:bg-slate-50">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">#{o.orderNumber}</p>
                  <p className="truncate text-sm text-slate-500">{date(o.placedAt)} · {o.items.map((i) => i.title).join(", ")}</p>
                </div>
                <StatusBadge status={o.status} />
                <span className="w-20 text-right text-sm font-medium">{money(o.total, o.currency)}</span>
                <ChevronRight className="size-4 text-slate-400" />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">No orders yet.</p>
      )}
    </div>
  );
}
