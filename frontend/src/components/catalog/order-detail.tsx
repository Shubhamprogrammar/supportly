"use client";

import { useState } from "react";
import { Badge, Button, ErrorNote, Field, Input, Modal, Select, StatusBadge } from "@/components/ui";
import { api } from "@/lib/api";
import { date, money } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import type { Order, OrderStatus } from "@/lib/types";

export const ORDER_STATUSES: OrderStatus[] = ["pending", "confirmed", "shipped", "delivered", "cancelled", "returned"];

type Props = { storeId: string; order: Order | null; onClose: () => void; onChanged: (o: Order) => void };

/** Order details with staff actions: status, tracking, cancel, start a return. */
export function OrderDetailModal(props: Props) {
  if (!props.order) return null;
  // Keyed by order: opening another order starts with fresh form state.
  return <OrderDetail key={props.order.id} {...props} order={props.order} />;
}

function OrderDetail({ storeId, order, onClose, onChanged }: Props & { order: Order }) {
  const [current, setCurrent] = useState<Order>(order);
  const [tracking, setTracking] = useState({
    carrier: order.fulfillment.carrier ?? "",
    trackingNumber: order.fulfillment.trackingNumber ?? "",
    trackingUrl: order.fulfillment.trackingUrl ?? "",
  });
  const [cancelReason, setCancelReason] = useState("");
  const [ret, setRet] = useState({ reason: "", skus: [] as string[] });
  const [panel, setPanel] = useState<"none" | "cancel" | "return">("none");
  const action = useAction();

  const base = `/stores/${storeId}/orders/${current.id}`;

  async function refresh() {
    const fresh = await api<Order>(base);
    setCurrent(fresh);
    onChanged(fresh);
  }

  async function patch(body: Record<string, unknown>) {
    const updated = await action.run(() => api<Order>(base, { method: "PATCH", body }));
    if (updated) await refresh();
  }

  const a = current.shippingAddress;

  return (
    <Modal open onClose={onClose} title={`Order #${current.orderNumber}`} wide>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusBadge status={current.status} />
        <Badge>{current.paymentStatus}</Badge>
        <span className="text-slate-500">Placed {date(current.placedAt, true)}</span>
        <span className="text-slate-500">· {current.customerEmail}</span>
      </div>

      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-slate-500">
            <th className="py-1 font-medium">Item</th>
            <th className="py-1 font-medium">SKU</th>
            <th className="py-1 text-right font-medium">Qty</th>
            <th className="py-1 text-right font-medium">Price</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {current.items.map((i) => (
            <tr key={i.sku}>
              <td className="py-1.5">{i.title}</td>
              <td className="py-1.5 font-mono text-xs">{i.sku}</td>
              <td className="py-1.5 text-right tabular-nums">{i.quantity}</td>
              <td className="py-1.5 text-right tabular-nums">{money(i.price * i.quantity, current.currency)}</td>
            </tr>
          ))}
          <tr>
            <td colSpan={3} className="py-1.5 text-right font-medium">Total</td>
            <td className="py-1.5 text-right font-semibold tabular-nums">{money(current.total, current.currency)}</td>
          </tr>
        </tbody>
      </table>

      <div className="grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Shipping address</p>
          {a ? (
            <p className="mt-1 text-slate-700">
              {[a.name, a.line1, a.city, a.state, a.pincode, a.country].filter(Boolean).join(", ")}
            </p>
          ) : (
            <p className="mt-1 text-slate-400">—</p>
          )}
        </div>
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Delivery</p>
          <p className="mt-1 text-slate-700">
            Shipped {date(current.fulfillment.shippedAt)} · Delivered {date(current.fulfillment.deliveredAt)}
          </p>
          {current.fulfillment.trackingUrl && (
            <a className="text-indigo-600 hover:underline" href={current.fulfillment.trackingUrl} target="_blank" rel="noreferrer">
              Track parcel
            </a>
          )}
        </div>
      </div>

      {current.returns.length > 0 && (
        <div className="text-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Returns</p>
          <ul className="mt-1 space-y-1">
            {current.returns.map((r) => (
              <li key={r.returnNumber} className="flex items-center gap-2">
                <span className="font-mono text-xs">{r.returnNumber}</span> <StatusBadge status={r.status} />
                <span className="text-slate-500">{date(r.createdAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-3 border-t border-slate-100 pt-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Status">
            <Select value={current.status} disabled={action.busy} onChange={(e) => patch({ status: e.target.value })}>
              {ORDER_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </Select>
          </Field>
          <Field label="Carrier"><Input value={tracking.carrier} onChange={(e) => setTracking({ ...tracking, carrier: e.target.value })} /></Field>
          <Field label="Tracking number"><Input value={tracking.trackingNumber} onChange={(e) => setTracking({ ...tracking, trackingNumber: e.target.value })} /></Field>
          <Field label="Tracking URL"><Input type="url" value={tracking.trackingUrl} onChange={(e) => setTracking({ ...tracking, trackingUrl: e.target.value })} /></Field>
          <Button
            variant="secondary"
            busy={action.busy}
            onClick={() =>
              patch({
                carrier: tracking.carrier.trim() || null,
                trackingNumber: tracking.trackingNumber.trim() || null,
                trackingUrl: tracking.trackingUrl.trim() || null,
              })
            }
          >
            Save tracking
          </Button>
        </div>

        <div className="flex gap-2">
          {current.canCancel && <Button variant="secondary" onClick={() => setPanel(panel === "cancel" ? "none" : "cancel")}>Cancel order…</Button>}
          <Button variant="secondary" onClick={() => setPanel(panel === "return" ? "none" : "return")}>Start a return…</Button>
        </div>

        {panel === "cancel" && (
          <div className="flex items-end gap-2 rounded-md bg-slate-50 p-3">
            <Field label="Reason" className="flex-1"><Input value={cancelReason} maxLength={500} onChange={(e) => setCancelReason(e.target.value)} /></Field>
            <Button
              variant="danger"
              busy={action.busy}
              disabled={!cancelReason.trim()}
              onClick={async () => {
                const ok = await action.run(() => api(`${base}/cancel`, { body: { reason: cancelReason.trim() } }));
                if (ok) {
                  setPanel("none");
                  await refresh();
                }
              }}
            >
              Cancel order
            </Button>
          </div>
        )}

        {panel === "return" && (
          <div className="space-y-3 rounded-md bg-slate-50 p-3">
            <Field label="Reason"><Input value={ret.reason} maxLength={500} onChange={(e) => setRet({ ...ret, reason: e.target.value })} /></Field>
            <div>
              <p className="text-sm font-medium text-slate-700">Items (none selected = whole order)</p>
              <div className="mt-1 flex flex-wrap gap-3">
                {current.items.map((i) => (
                  <label key={i.sku} className="flex items-center gap-1.5 text-sm">
                    <input
                      type="checkbox"
                      checked={ret.skus.includes(i.sku)}
                      onChange={(e) => setRet({ ...ret, skus: e.target.checked ? [...ret.skus, i.sku] : ret.skus.filter((s) => s !== i.sku) })}
                    />
                    {i.title}
                  </label>
                ))}
              </div>
            </div>
            <Button
              busy={action.busy}
              disabled={!ret.reason.trim()}
              onClick={async () => {
                const ok = await action.run(() =>
                  api(`${base}/returns`, { body: { reason: ret.reason.trim(), itemSkus: ret.skus.length ? ret.skus : null } }),
                );
                if (ok) {
                  setPanel("none");
                  await refresh();
                }
              }}
            >
              Create return
            </Button>
          </div>
        )}
        <ErrorNote error={action.error} />
      </div>
    </Modal>
  );
}
