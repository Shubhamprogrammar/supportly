"use client";

import Link from "next/link";
import { money } from "@/lib/format";
import { useCart } from "./cart";

/** The order summary, the cart as a hidden form field, and the submit button. */
export function CheckoutSummary({ currency }: { currency: string }) {
  const { lines, subtotal } = useCart();
  const cart = JSON.stringify(lines.map((l) => ({ sku: l.sku, quantity: l.quantity })));

  return (
    <aside className="h-fit rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <h2 className="font-semibold">Order summary</h2>
      {lines.length ? (
        <ul className="mt-4 space-y-3 text-sm">
          {lines.map((l) => (
            <li key={l.sku} className="flex justify-between gap-3">
              <span className="min-w-0 truncate">{l.title} × {l.quantity}</span>
              <span className="shrink-0">{money(l.price * l.quantity, currency)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-slate-500">Your cart is empty. <Link href="/products" className="underline">Shop</Link></p>
      )}
      <div className="mt-4 flex justify-between border-t border-slate-200 pt-4 text-sm font-semibold">
        <span>Total</span>
        <span>{money(subtotal, currency)}</span>
      </div>
      <p className="mt-1 text-xs text-slate-500">Prices are confirmed when you place the order.</p>
      <input type="hidden" name="cart" value={cart} />
      <button type="submit" disabled={!lines.length} className="mt-5 w-full rounded-full bg-slate-900 px-6 py-3 text-sm font-semibold text-white hover:bg-slate-700 disabled:opacity-40">
        Place order
      </button>
    </aside>
  );
}
