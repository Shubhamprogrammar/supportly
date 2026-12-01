import { ExternalLink, MessageCircle } from "lucide-react";
import { date, money } from "@/lib/format";
import type { Order } from "@/lib/store-api";
import { StatusBadge } from "./status-badge";

const PAYMENT: Record<string, string> = { cod: "Cash on delivery", paid: "Paid", pending: "Payment pending", refunded: "Refunded" };

export function OrderView({ order }: { order: Order }) {
  const f = order.fulfillment;
  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-slate-500">Order #{order.orderNumber} · placed {date(order.placedAt)}</p>
            <p className="mt-1 text-sm text-slate-500">{PAYMENT[order.paymentStatus] ?? order.paymentStatus}{order.shippingAddress ? ` · to ${order.shippingAddress.city} ${order.shippingAddress.pincode}` : ""}</p>
          </div>
          <StatusBadge status={order.status} />
        </div>
        {(f.carrier || f.trackingNumber) && (
          <div className="mt-4 rounded-xl bg-slate-50 p-4 text-sm">
            <p>
              Shipped with <span className="font-medium">{f.carrier ?? "our courier"}</span>
              {f.shippedAt ? ` on ${date(f.shippedAt)}` : ""}
              {f.deliveredAt ? ` · delivered ${date(f.deliveredAt)}` : ""}
            </p>
            {f.trackingUrl && (
              <a href={f.trackingUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 font-medium text-slate-900 underline">
                Track {f.trackingNumber ?? "shipment"} <ExternalLink className="size-3.5" />
              </a>
            )}
          </div>
        )}
        <ul className="mt-5 divide-y divide-slate-100 text-sm">
          {order.items.map((item) => (
            <li key={item.sku} className="flex justify-between gap-3 py-3">
              <span>{item.title} <span className="text-slate-500">× {item.quantity}</span></span>
              <span>{money(item.price * item.quantity, order.currency)}</span>
            </li>
          ))}
        </ul>
        <div className="flex justify-between border-t border-slate-200 pt-4 font-semibold">
          <span>Total</span>
          <span>{money(order.total, order.currency)}</span>
        </div>
        {order.returns.length > 0 && (
          <p className="mt-4 text-sm text-slate-600">Returns: {order.returns.map((r) => `${r.returnNumber} (${r.status})`).join(", ")}</p>
        )}
      </div>
      <p className="flex items-start gap-3 rounded-2xl bg-indigo-50 p-4 text-sm text-indigo-900 ring-1 ring-indigo-100">
        <MessageCircle className="mt-0.5 size-4 shrink-0" />
        Questions about this order? Use the chat at the bottom right — you&apos;re already verified, so it can look up this order, track it or start a return.
      </p>
    </div>
  );
}
