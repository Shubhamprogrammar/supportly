"use client";

import { Minus, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { money } from "@/lib/format";
import { MAX_QUANTITY, useCart } from "./cart";
import { ProductImage } from "./product-image";

export function CartView({ currency }: { currency: string }) {
  const { lines, subtotal, setQuantity, remove } = useCart();

  if (!lines.length) {
    return (
      <div className="mt-8 rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
        <p className="text-slate-600">Your cart is empty.</p>
        <Link href="/products" className="mt-4 inline-block rounded-full bg-slate-900 px-6 py-3 text-sm font-semibold text-white">Start shopping</Link>
      </div>
    );
  }

  return (
    <div className="mt-8 grid gap-8 md:grid-cols-[1fr_280px]">
      <ul className="divide-y divide-slate-200 rounded-2xl bg-white px-5 shadow-sm ring-1 ring-slate-200">
        {lines.map((line) => (
          <li key={line.sku} className="flex gap-4 py-5">
            <Link href={`/products/${encodeURIComponent(line.sku)}`} className="w-20 shrink-0">
              <ProductImage title={line.title} category={line.category} imageUrl={null} className="rounded-xl" />
            </Link>
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex justify-between gap-3">
                <Link href={`/products/${encodeURIComponent(line.sku)}`} className="truncate font-medium hover:underline">{line.title}</Link>
                <p className="shrink-0 font-medium">{money(line.price * line.quantity, currency)}</p>
              </div>
              <p className="text-xs text-slate-500">{money(line.price, currency)} each</p>
              <div className="mt-auto flex items-center justify-between pt-3">
                <div className="flex items-center rounded-full border border-slate-300">
                  <button type="button" onClick={() => setQuantity(line.sku, line.quantity - 1)} disabled={line.quantity <= 1} className="p-2 disabled:opacity-30" aria-label={`Fewer ${line.title}`}>
                    <Minus className="size-3.5" />
                  </button>
                  <span className="w-7 text-center text-sm">{line.quantity}</span>
                  <button type="button" onClick={() => setQuantity(line.sku, line.quantity + 1)} disabled={line.quantity >= MAX_QUANTITY} className="p-2 disabled:opacity-30" aria-label={`More ${line.title}`}>
                    <Plus className="size-3.5" />
                  </button>
                </div>
                <button type="button" onClick={() => remove(line.sku)} className="flex items-center gap-1 text-sm text-slate-500 hover:text-rose-600">
                  <Trash2 className="size-4" /> Remove
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      <aside className="h-fit rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <div className="flex justify-between text-sm"><span>Subtotal</span><span className="font-medium">{money(subtotal, currency)}</span></div>
        <div className="mt-2 flex justify-between text-sm text-slate-500"><span>Shipping</span><span>{subtotal >= 999 ? "Free" : "Calculated at checkout"}</span></div>
        <Link href="/checkout" className="mt-5 block rounded-full bg-slate-900 px-6 py-3 text-center text-sm font-semibold text-white hover:bg-slate-700">Checkout</Link>
        <Link href="/products" className="mt-3 block text-center text-sm text-slate-600 hover:text-slate-900">Continue shopping</Link>
      </aside>
    </div>
  );
}
