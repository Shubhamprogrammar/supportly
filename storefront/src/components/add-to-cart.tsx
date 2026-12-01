"use client";

import { Check, Minus, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { MAX_QUANTITY, useCart } from "./cart";

export function AddToCart({ product }: { product: { sku: string; title: string; price: number; category: string | null; stock: number } }) {
  const { add } = useCart();
  const limit = Math.max(0, Math.min(MAX_QUANTITY, product.stock));
  const [quantity, setQuantity] = useState(1);
  const [added, setAdded] = useState(false);

  if (limit === 0) return <p className="rounded-xl bg-slate-100 px-4 py-3 text-sm font-medium text-slate-600">Out of stock</p>;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <div className="flex items-center rounded-full border border-slate-300 bg-white">
          <button type="button" onClick={() => setQuantity((q) => Math.max(1, q - 1))} className="p-3 disabled:opacity-30" disabled={quantity <= 1} aria-label="Fewer">
            <Minus className="size-4" />
          </button>
          <span className="w-8 text-center text-sm font-medium" aria-live="polite">{quantity}</span>
          <button type="button" onClick={() => setQuantity((q) => Math.min(limit, q + 1))} className="p-3 disabled:opacity-30" disabled={quantity >= limit} aria-label="More">
            <Plus className="size-4" />
          </button>
        </div>
        <button
          type="button"
          onClick={() => {
            add({ sku: product.sku, title: product.title, price: product.price, category: product.category }, quantity);
            setAdded(true);
          }}
          className="flex-1 rounded-full bg-slate-900 px-6 py-3 text-sm font-semibold text-white hover:bg-slate-700"
        >
          Add to cart
        </button>
      </div>
      {added && (
        <p className="flex items-center gap-2 text-sm text-emerald-700">
          <Check className="size-4" /> Added. <Link href="/cart" className="font-medium underline">View cart</Link>
        </p>
      )}
    </div>
  );
}
