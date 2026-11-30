"use client";

import { Plus, ShoppingBag, Trash2, Upload } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { CsvImportModal } from "@/components/catalog/csv-import";
import { ORDER_STATUSES, OrderDetailModal } from "@/components/catalog/order-detail";
import { canAdmin, useStore } from "@/components/session";
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner, StatusBadge, Table, Td } from "@/components/ui";
import { api } from "@/lib/api";
import { date, money } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import type { Order, OrderStatus, PaymentStatus } from "@/lib/types";

type Line = { sku: string; title: string; quantity: string; price: string };

export default function OrdersPage() {
  const { store } = useStore();
  const admin = canAdmin(store);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<OrderStatus | "">("");
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (status) params.set("status", status);
  const qs = params.toString();
  const { data, error, reload, setData } = useApi<Order[]>(`/stores/${store.id}/orders${qs ? `?${qs}` : ""}`);
  const [selected, setSelected] = useState<Order | null>(null);
  const [importing, setImporting] = useState(false);
  const [creating, setCreating] = useState(false);

  return (
    <div className="p-6 lg:p-8">
      <PageHeader
        title="Orders"
        description="Shoppers can ask the assistant about these once they verify their email."
        actions={
          admin && (
            <>
              <Button variant="secondary" onClick={() => setImporting(true)}><Upload className="size-4" /> Import CSV</Button>
              <Button onClick={() => setCreating(true)}><Plus className="size-4" /> New order</Button>
            </>
          )
        }
      />
      <Card>
        <div className="mb-4 flex flex-wrap gap-3">
          <Input placeholder="Search order number or email" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
          <Select value={status} onChange={(e) => setStatus(e.target.value as OrderStatus | "")} className="max-w-[12rem]">
            <option value="">All statuses</option>
            {ORDER_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
        </div>
        <ErrorNote error={error} />
        {!data ? (
          !error && <Spinner />
        ) : (
          <Table
            head={["Order", "Customer", "Status", "Payment", "Total", "Placed"]}
            empty={data.length === 0 && <Empty icon={<ShoppingBag className="size-10" />} title="No orders">{query || status ? "Nothing matches these filters." : "Import orders or connect Shopify."}</Empty>}
          >
            {data.map((o) => (
              <tr key={o.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setSelected(o)}>
                <Td className="font-medium text-slate-900">#{o.orderNumber}</Td>
                <Td>{o.customerEmail}</Td>
                <Td>
                  <span className="flex gap-1">
                    <StatusBadge status={o.status} />
                    {o.returns.length > 0 && <Badge color="yellow">return</Badge>}
                  </span>
                </Td>
                <Td><Badge>{o.paymentStatus}</Badge></Td>
                <Td className="tabular-nums">{money(o.total, o.currency)}</Td>
                <Td>{date(o.placedAt)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <OrderDetailModal
        storeId={store.id}
        order={selected}
        onClose={() => setSelected(null)}
        onChanged={(o) => setData((list) => list?.map((x) => (x.id === o.id ? o : x)))}
      />

      <CsvImportModal
        open={importing}
        onClose={() => setImporting(false)}
        path={`/stores/${store.id}/orders/import`}
        title="Import orders"
        columns="order_number,email,sku,title,quantity,price[,name,status,carrier,tracking_number,city,pincode,placed_at] (one row per item)"
        onImported={() => void reload()}
      />

      {creating && <NewOrderModal storeId={store.id} currency={store.currency} onClose={() => setCreating(false)} onCreated={() => void reload()} />}
    </div>
  );
}

function NewOrderModal({ storeId, currency, onClose, onCreated }: { storeId: string; currency: string; onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState({ orderNumber: "", customerEmail: "", customerName: "", status: "confirmed" as OrderStatus, paymentStatus: "paid" as PaymentStatus, city: "", pincode: "" });
  const [lines, setLines] = useState<Line[]>([{ sku: "", title: "", quantity: "1", price: "" }]);
  const { busy, error, run } = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const ok = await run(() =>
      api(`/stores/${storeId}/orders`, {
        body: {
          orderNumber: form.orderNumber.trim(),
          customerEmail: form.customerEmail.trim(),
          customerName: form.customerName.trim() || undefined,
          status: form.status,
          paymentStatus: form.paymentStatus,
          items: lines.map((l) => ({ sku: l.sku.trim(), title: l.title.trim(), quantity: Math.max(1, Math.trunc(Number(l.quantity) || 1)), price: Number(l.price) || 0 })),
          shippingAddress: form.city.trim() ? { city: form.city.trim(), pincode: form.pincode.trim() } : null,
        },
      }),
    );
    if (ok) {
      onCreated();
      onClose();
    }
  }

  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  return (
    <Modal
      open
      onClose={onClose}
      title="New order"
      wide
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button form="new-order" type="submit" busy={busy}>Create order</Button>
        </>
      }
    >
      <form id="new-order" onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Order number"><Input required pattern="#?[A-Za-z0-9_-]+" maxLength={40} value={form.orderNumber} onChange={(e) => setForm({ ...form, orderNumber: e.target.value })} /></Field>
          <Field label="Customer email"><Input required type="email" value={form.customerEmail} onChange={(e) => setForm({ ...form, customerEmail: e.target.value })} /></Field>
          <Field label="Customer name"><Input value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} /></Field>
          <Field label="Status">
            <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as OrderStatus })}>
              {ORDER_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </Select>
          </Field>
          <Field label="Payment">
            <Select value={form.paymentStatus} onChange={(e) => setForm({ ...form, paymentStatus: e.target.value as PaymentStatus })}>
              {["paid", "pending", "cod", "refunded"].map((s) => <option key={s} value={s}>{s}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="City"><Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></Field>
            <Field label="Pincode"><Input value={form.pincode} onChange={(e) => setForm({ ...form, pincode: e.target.value })} /></Field>
          </div>
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium text-slate-700">Items</p>
          {lines.map((l, i) => (
            <div key={i} className="flex gap-2">
              <Input required placeholder="SKU" value={l.sku} onChange={(e) => setLine(i, { sku: e.target.value })} className="w-28" />
              <Input required placeholder="Title" value={l.title} onChange={(e) => setLine(i, { title: e.target.value })} />
              <Input required type="number" min={1} value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} className="w-20" aria-label="Quantity" />
              <Input required type="number" min={0} step="0.01" placeholder={`Price ${currency}`} value={l.price} onChange={(e) => setLine(i, { price: e.target.value })} className="w-28" />
              <Button type="button" variant="ghost" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove item"><Trash2 className="size-4" /></Button>
            </div>
          ))}
          <Button type="button" size="sm" variant="secondary" onClick={() => setLines([...lines, { sku: "", title: "", quantity: "1", price: "" }])}><Plus className="size-4" /> Add item</Button>
        </div>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}
