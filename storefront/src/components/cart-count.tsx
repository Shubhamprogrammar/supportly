"use client";

import { ShoppingBag } from "lucide-react";
import Link from "next/link";
import { useCart } from "./cart";

export function CartCount() {
  const { count } = useCart();
  return (
    <Link href="/cart" className="relative rounded-full p-2 text-slate-700 hover:bg-slate-100" aria-label={`Cart, ${count} items`}>
      <ShoppingBag className="size-5" />
      {count > 0 && <span className="absolute -right-0.5 -top-0.5 flex size-5 items-center justify-center rounded-full bg-slate-900 text-[10px] font-semibold text-white">{count}</span>}
    </Link>
  );
}
