import type { Metadata } from "next";
import { CartView } from "@/components/cart-view";
import { getStore } from "@/lib/store";

export const metadata: Metadata = { title: "Your cart" };

export default async function CartPage() {
  const store = await getStore();
  return (
    <div className="mx-auto max-w-4xl px-5 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">Your cart</h1>
      <CartView currency={store.currency} />
    </div>
  );
}
