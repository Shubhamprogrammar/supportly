"use client";

import { BookOpen, Check, ExternalLink, Headset, Package, RotateCcw, ShieldCheck, Truck, X } from "lucide-react";
import { date, money } from "@/lib/format";
import type { Card } from "@/lib/types";

const STEPS = ["confirmed", "shipped", "delivered"] as const;
const LABEL: Record<string, string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
  returned: "Returned",
};

function OrderCard({ order }: { order: Card["order"] }) {
  const step = STEPS.indexOf(order.status === "pending" ? "confirmed" : order.status);
  const f = order.fulfillment ?? {};
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 font-semibold text-slate-900">
          <Package className="size-3.5" /> Order #{order.orderNumber}
        </span>
        <span className="text-slate-500">{money(order.total, order.currency)}</span>
      </div>
      {step >= 0 ? (
        <ol className="mt-3 flex items-center gap-1" aria-label={`Status: ${LABEL[order.status]}`}>
          {STEPS.map((s, i) => (
            <li key={s} className="flex flex-1 flex-col items-center gap-1">
              <span className={`h-1.5 w-full rounded-full ${i <= step ? "bg-[var(--brand)]" : "bg-slate-200"}`} />
              <span className={i <= step ? "font-medium text-slate-800" : "text-slate-400"}>{LABEL[s]}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 font-medium text-slate-700">{LABEL[order.status] ?? order.status}</p>
      )}
      <ul className="mt-3 space-y-0.5 text-slate-600">
        {order.items?.slice(0, 4).map((item: { sku: string; title: string; quantity: number }) => (
          <li key={item.sku}>
            {item.quantity} × {item.title}
          </li>
        ))}
      </ul>
      {(f.carrier || f.trackingNumber) && (
        <p className="mt-2 flex items-center gap-1.5 text-slate-600">
          <Truck className="size-3.5" /> {f.carrier} {f.trackingNumber}
          {f.trackingUrl && (
            <a href={f.trackingUrl} target="_blank" rel="noreferrer noopener" className="ml-auto inline-flex items-center gap-0.5 font-medium text-[var(--brand)]">
              Track <ExternalLink className="size-3" />
            </a>
          )}
        </p>
      )}
      {f.deliveredAt && <p className="mt-1 text-slate-500">Delivered {date(f.deliveredAt)}</p>}
    </div>
  );
}

function ProductsCard({ items }: { items: Card["items"] }) {
  return (
    <div className="flex snap-x gap-2 overflow-x-auto pb-1">
      {items.map((p: { id: string; title: string; price: number; currency: string; inStock: boolean; url: string | null; imageUrl: string | null }) => (
        <a
          key={p.id}
          href={p.url ?? undefined}
          target="_blank"
          rel="noreferrer noopener"
          className="w-36 shrink-0 snap-start rounded-lg border border-slate-200 bg-white p-2 text-xs hover:border-[var(--brand)]"
        >
          <div className="mb-2 flex aspect-square items-center justify-center overflow-hidden rounded bg-slate-100">
            {p.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.imageUrl} alt="" className="size-full object-cover" />
            ) : (
              <Package className="size-6 text-slate-300" />
            )}
          </div>
          <p className="line-clamp-2 font-medium text-slate-900">{p.title}</p>
          <p className="mt-1 text-slate-600">{money(p.price, p.currency)}</p>
          <p className={p.inStock ? "text-emerald-600" : "text-red-600"}>{p.inStock ? "In stock" : "Out of stock"}</p>
        </a>
      ))}
    </div>
  );
}

export interface CardActions {
  onConfirm: (confirmationId: string, decision: "approve" | "reject") => void;
  onVerify: () => void;
  verified: boolean;
  busyConfirmation: string | null;
}

export function MessageCards({ cards, actions }: { cards: Card[]; actions: CardActions }) {
  if (!cards.length) return null;
  return (
    <div className="mt-2 space-y-2">
      {cards.map((card, i) => {
        switch (card.type) {
          case "order":
            return <OrderCard key={i} order={card.order} />;
          case "orders":
            return (
              <div key={i} className="space-y-2">
                {card.items.slice(0, 3).map((o: Card["order"]) => (
                  <OrderCard key={o.orderNumber} order={o} />
                ))}
              </div>
            );
          case "products":
            return card.items?.length ? <ProductsCard key={i} items={card.items} /> : null;
          case "sources":
            return (
              <p key={i} className="flex items-center gap-1 text-[11px] text-slate-500">
                <BookOpen className="size-3" /> From: {card.items.join(", ")}
              </p>
            );
          case "return":
            return (
              <div key={i} className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                <RotateCcw className="size-4" />
                <span>
                  Return <b>{card.return.returnNumber}</b> requested for order #{card.return.orderNumber}
                </span>
              </div>
            );
          case "handoff":
            return (
              <div key={i} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <Headset className="size-4" /> Our team has your request{card.ticketNumber ? ` (ticket #${card.ticketNumber})` : ""}.
              </div>
            );
          case "verify":
            return actions.verified ? null : (
              <button
                key={i}
                onClick={actions.onVerify}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--brand)] px-3 py-2 text-xs font-medium text-white hover:opacity-90"
              >
                <ShieldCheck className="size-4" /> Verify it&apos;s you
              </button>
            );
          case "confirmation":
            return (
              <div key={i} className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                <p className="font-medium">{card.summary}</p>
                {card.state === "pending" ? (
                  <div className="mt-2 flex gap-2">
                    <button
                      disabled={actions.busyConfirmation === card.confirmationId}
                      onClick={() => actions.onConfirm(card.confirmationId, "approve")}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-md bg-[var(--brand)] px-2 py-1.5 font-medium text-white disabled:opacity-60"
                    >
                      <Check className="size-3.5" /> Confirm
                    </button>
                    <button
                      disabled={actions.busyConfirmation === card.confirmationId}
                      onClick={() => actions.onConfirm(card.confirmationId, "reject")}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-md bg-white px-2 py-1.5 font-medium text-slate-700 ring-1 ring-slate-300 disabled:opacity-60"
                    >
                      <X className="size-3.5" /> Cancel
                    </button>
                  </div>
                ) : (
                  <p className="mt-1 text-amber-800">{card.state === "approved" ? "Confirmed" : card.state === "rejected" ? "Cancelled" : "Didn't go through"}</p>
                )}
              </div>
            );
          default:
            return null;
        }
      })}
    </div>
  );
}
