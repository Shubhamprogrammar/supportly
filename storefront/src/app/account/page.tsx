import { ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard, AuthField, AuthForm, FormError, FormNotice, one, type Search } from "@/components/auth-form";
import { StatusBadge } from "@/components/status-badge";
import { date, money } from "@/lib/format";
import { currentShopper } from "@/lib/session";
import { storeApi } from "@/lib/store-api";

export const metadata: Metadata = { title: "Your account" };

const ERRORS: Record<string, string> = {
  wrong: "That email and password don't match. Check both and try again.",
  invalid: "Enter your email and password.",
  exists: "That account is already set up. Sign in with your email and password.",
  too_many: "Too many attempts. Wait a few minutes and try again.",
  failed: "We couldn't sign you in right now. Please try again.",
};

const NOTICES: Record<string, string> = {
  welcome: "Your email is confirmed and your account is ready.",
  password_changed: "Your password has been changed.",
};

export default async function Account({ searchParams }: { searchParams: Promise<Search> }) {
  const [params, shopper] = await Promise.all([searchParams, currentShopper()]);
  const next = one(params, "next");

  if (!shopper) {
    return (
      <AuthCard
        title="Sign in"
        intro={<>New here? <Link href="/account/create" className="font-medium text-slate-900 underline underline-offset-2">Create an account</Link></>}
      >
        <FormError message={ERRORS[one(params, "error")]} />
        <AuthForm action="/account/sign-in" submit="Sign in">
          <input type="hidden" name="next" value={next} />
          <AuthField label="Email" name="email" type="email" autoComplete="email" />
          <AuthField label="Password" name="password" type="password" autoComplete="current-password" />
          <p className="text-right text-sm">
            <Link href="/account/forgot-password" className="text-slate-600 hover:text-slate-900">Forgot your password?</Link>
          </p>
        </AuthForm>
      </AuthCard>
    );
  }

  const orders = await storeApi.orders(shopper.email);
  return (
    <div className="mx-auto max-w-3xl px-5 py-10">
      {NOTICES[one(params, "notice")] && <div className="-mt-5 mb-6"><FormNotice message={NOTICES[one(params, "notice")]} /></div>}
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
