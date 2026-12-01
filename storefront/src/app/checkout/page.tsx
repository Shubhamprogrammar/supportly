import { AlertCircle } from "lucide-react";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { CheckoutSummary } from "@/components/checkout-summary";
import { CHECKOUT_FLASH_COOKIE, type CheckoutFields } from "@/lib/checkout";
import { currentShopper } from "@/lib/session";
import { getStore } from "@/lib/store";

export const metadata: Metadata = { title: "Checkout" };

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

function errorMessage(params: Search): string | null {
  const sku = one(params.sku);
  switch (one(params.error)) {
    case "":
      return null;
    case "invalid":
      return one(params.message).slice(0, 200) || "Please check the form.";
    case "out_of_stock": {
      const available = Number(one(params.available));
      return available > 0
        ? `Only ${available} of ${sku} ${available === 1 ? "is" : "are"} left. Lower the quantity in your cart and try again.`
        : `${sku} just sold out. Remove it from your cart and try again.`;
    }
    case "unknown_product":
      return `${sku} is no longer available. Remove it from your cart and try again.`;
    default:
      return "We couldn't place your order. Please try again in a moment.";
  }
}

function Field({ label, name, value, ...rest }: { label: string; name: keyof CheckoutFields; value?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block">
      <span className="text-sm font-medium text-slate-700">{label}</span>
      <input name={name} defaultValue={value} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-slate-900" {...rest} />
    </label>
  );
}

export default async function Checkout({ searchParams }: { searchParams: Promise<Search> }) {
  const [params, store, shopper, jar] = await Promise.all([searchParams, getStore(), currentShopper(), cookies()]);
  // Orders belong to an account: sign in (or create one) first, then come back here.
  if (!shopper) redirect("/account?next=/checkout");
  let saved: Partial<CheckoutFields> = {};
  try {
    saved = JSON.parse(jar.get(CHECKOUT_FLASH_COOKIE)?.value ?? "{}") as Partial<CheckoutFields>;
  } catch {
    // ignore a damaged cookie
  }
  const value = (k: keyof CheckoutFields) => (typeof saved[k] === "string" ? (saved[k] as string) : undefined);
  const error = errorMessage(params);

  return (
    <div className="mx-auto max-w-5xl px-5 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">Checkout</h1>
      {error && (
        <p role="alert" className="mt-5 flex items-start gap-2 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800 ring-1 ring-rose-200">
          <AlertCircle className="mt-0.5 size-4 shrink-0" /> {error}
        </p>
      )}
      <form method="post" action="/checkout/place-order" className="mt-8 grid gap-8 md:grid-cols-[1fr_320px]">
        <div className="space-y-8">
          <fieldset className="space-y-4 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
            <legend className="sr-only">Contact</legend>
            <h2 className="font-semibold">Contact</h2>
            <Field label="Full name" name="name" value={value("name") ?? shopper.name} required autoComplete="name" />
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="text-sm font-medium text-slate-700">Email</span>
                <input value={shopper.email} readOnly aria-readonly className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-600 outline-none" />
              </label>
              <Field label="Mobile (optional)" name="phone" value={value("phone")} inputMode="numeric" autoComplete="tel-national" placeholder="98XXXXXXXX" />
            </div>
          </fieldset>
          <fieldset className="space-y-4 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
            <legend className="sr-only">Shipping address</legend>
            <h2 className="font-semibold">Shipping address</h2>
            <Field label="Address" name="line1" value={value("line1")} required autoComplete="street-address" placeholder="House, street, area" />
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="City" name="city" value={value("city")} required autoComplete="address-level2" />
              <Field label="State" name="state" value={value("state")} autoComplete="address-level1" />
              <Field label="Pincode" name="pincode" value={value("pincode")} required inputMode="numeric" pattern="\d{6}" autoComplete="postal-code" />
            </div>
          </fieldset>
          <fieldset className="space-y-3 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
            <legend className="sr-only">Payment</legend>
            <h2 className="font-semibold">Payment</h2>
            {[
              { id: "cod", title: "Cash on delivery", text: "Pay when your order arrives." },
              { id: "prepaid", title: "Pay now (demo)", text: "No real payment is taken: the order is simply marked as paid." },
            ].map((p) => (
              <label key={p.id} className="flex cursor-pointer gap-3 rounded-xl border border-slate-200 p-4 has-[:checked]:border-slate-900 has-[:checked]:bg-slate-50">
                <input type="radio" name="payment" value={p.id} defaultChecked={(value("payment") ?? "cod") === p.id} className="mt-1" />
                <span>
                  <span className="block text-sm font-medium">{p.title}</span>
                  <span className="block text-sm text-slate-500">{p.text}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </div>
        <CheckoutSummary currency={store.currency} />
      </form>
    </div>
  );
}
