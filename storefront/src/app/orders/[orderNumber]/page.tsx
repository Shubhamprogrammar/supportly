import { CheckCircle2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ClearCart } from "@/components/clear-cart";
import { OrderView } from "@/components/order-view";
import { currentShopper } from "@/lib/session";
import { orNull, storeApi } from "@/lib/store-api";

type Props = { params: Promise<{ orderNumber: string }>; searchParams: Promise<{ placed?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `Order #${decodeURIComponent((await params).orderNumber)}` };
}

/** One order, for the signed-in shopper who placed it. */
export default async function OrderPage({ params, searchParams }: Props) {
  const [{ orderNumber: raw }, { placed }, shopper] = await Promise.all([params, searchParams, currentShopper()]);
  const orderNumber = decodeURIComponent(raw);
  if (!shopper) redirect(`/account?next=${encodeURIComponent(`/orders/${orderNumber}`)}`);
  const order = await orNull(storeApi.order(orderNumber, shopper.email));
  if (!order) notFound();

  return (
    <div className="mx-auto max-w-3xl px-5 py-10">
      {placed && (
        <div className="mb-8 rounded-2xl bg-emerald-50 p-6 ring-1 ring-emerald-200">
          <ClearCart />
          <p className="flex items-center gap-2 text-lg font-semibold text-emerald-900"><CheckCircle2 className="size-6" /> Thank you{shopper.name ? `, ${shopper.name.split(" ")[0]}` : ""}!</p>
          <p className="mt-1 text-sm text-emerald-900/80">Your order #{order.orderNumber} is confirmed. We&apos;ll email {shopper.email} when it ships.</p>
        </div>
      )}
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">Order #{order.orderNumber}</h1>
        <Link href="/account" className="text-sm text-slate-600 hover:text-slate-900">All orders</Link>
      </div>
      <OrderView order={order} />
    </div>
  );
}
