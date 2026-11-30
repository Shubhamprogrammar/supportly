"use client";

import { ArrowLeft, Brain } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { OrderDetailModal } from "@/components/catalog/order-detail";
import { useStore } from "@/components/session";
import { Badge, Button, Card, Empty, ErrorNote, PageHeader, Spinner, StatusBadge, Table, Td } from "@/components/ui";
import { api } from "@/lib/api";
import { date, money, timeAgo } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import type { Customer, Memory, Order } from "@/lib/types";

type Detail = { customer: Customer; orders: Order[]; memories: Memory[] | null };

export default function CustomerPage() {
  const { store } = useStore();
  const { customerId } = useParams<{ customerId: string }>();
  const { data, error, setData } = useApi<Detail>(`/stores/${store.id}/customers/${customerId}`);
  const [selected, setSelected] = useState<Order | null>(null);
  const forget = useAction();

  if (error) return <div className="p-6 lg:p-8"><ErrorNote error={error} /></div>;
  if (!data) return <Spinner />;
  const { customer, orders, memories } = data;

  return (
    <div className="p-6 lg:p-8">
      <Link href={`/stores/${store.id}/customers`} className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900">
        <ArrowLeft className="size-4" /> Customers
      </Link>
      <PageHeader
        title={customer.name ?? customer.email ?? "Anonymous visitor"}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {customer.email}
            {customer.verified ? <Badge color="green">Verified {date(customer.emailVerifiedAt)}</Badge> : <Badge>Not verified</Badge>}
            <span>Last seen {customer.lastSeenAt ? timeAgo(customer.lastSeenAt) : "—"}</span>
          </span>
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Orders" className="lg:col-span-2">
          <Table head={["Order", "Status", "Total", "Placed"]} empty={orders.length === 0 && <Empty title="No orders" />}>
            {orders.map((o) => (
              <tr key={o.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setSelected(o)}>
                <Td className="font-medium">#{o.orderNumber}</Td>
                <Td><StatusBadge status={o.status} /></Td>
                <Td className="tabular-nums">{money(o.total, o.currency)}</Td>
                <Td>{date(o.placedAt)}</Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="What the AI remembers" description="Facts from earlier chats. They help the assistant, but never replace order data.">
          {memories === null ? (
            <p className="text-sm text-slate-500">The AI service is unavailable, so memories can&apos;t be shown right now.</p>
          ) : memories.length === 0 ? (
            <Empty icon={<Brain className="size-8" />} title="Nothing remembered yet" />
          ) : (
            <ul className="-my-2 divide-y divide-slate-100">
              {memories.map((m) => (
                <li key={m.id} className="flex items-start justify-between gap-3 py-2.5">
                  <div>
                    <p className="text-sm text-slate-800">{m.content}</p>
                    <p className="mt-0.5 text-xs text-slate-400">{m.category} · {date(m.created_at)}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    busy={forget.busy}
                    onClick={async () => {
                      const ok = await forget.run(() => api(`/stores/${store.id}/customers/${customer.id}/memories/${m.id}`, { method: "DELETE" }).then(() => true));
                      if (ok) setData({ ...data, memories: memories.filter((x) => x.id !== m.id) });
                    }}
                  >
                    Forget
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <ErrorNote error={forget.error} className="mt-3" />
        </Card>
      </div>
      <OrderDetailModal
        storeId={store.id}
        order={selected}
        onClose={() => setSelected(null)}
        onChanged={(o) => setData({ ...data, orders: orders.map((x) => (x.id === o.id ? o : x)) })}
      />
    </div>
  );
}
