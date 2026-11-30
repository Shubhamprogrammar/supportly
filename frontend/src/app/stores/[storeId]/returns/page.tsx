"use client";

import { MessageSquare, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useStore } from "@/components/session";
import { Badge, Card, Empty, ErrorNote, PageHeader, Select, Spinner, Table, Td } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { date } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { ReturnRequest, ReturnStatus } from "@/lib/types";

const STATUSES: ReturnStatus[] = ["requested", "approved", "rejected", "received", "refunded"];

export default function ReturnsPage() {
  const { store } = useStore();
  const [status, setStatus] = useState<ReturnStatus | "">("");
  const { data, error, setData } = useApi<ReturnRequest[]>(`/stores/${store.id}/returns${status ? `?status=${status}` : ""}`);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function change(r: ReturnRequest, next: ReturnStatus) {
    setSaveError(null);
    try {
      await api(`/stores/${store.id}/returns/${r.id}`, { method: "PATCH", body: { status: next } });
      setData((list) => list?.map((x) => (x.id === r.id ? { ...x, status: next } : x)));
    } catch (e) {
      setSaveError(errorMessage(e));
    }
  }

  return (
    <div className="p-6 lg:p-8">
      <PageHeader title="Returns" description="Return requests started by shoppers through the assistant, or by your team." />
      <Card>
        <Select value={status} onChange={(e) => setStatus(e.target.value as ReturnStatus | "")} className="mb-4 max-w-[12rem]">
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
        <ErrorNote error={error ?? (saveError ? new Error(saveError) : undefined)} className="mb-3" />
        {!data ? (
          !error && <Spinner />
        ) : (
          <Table
            head={["Return", "Order", "Customer", "Reason", "Created by", "Created", "Status", ""]}
            empty={data.length === 0 && <Empty icon={<RotateCcw className="size-10" />} title="No returns">Returns appear here when shoppers ask the assistant to return an item.</Empty>}
          >
            {data.map((r) => (
              <tr key={r.id}>
                <Td className="font-mono text-xs font-medium text-slate-900">{r.returnNumber}</Td>
                <Td>#{r.orderNumber}</Td>
                <Td>{r.customerEmail ?? "—"}</Td>
                <Td className="max-w-xs truncate" >{r.reason}{r.itemSkus?.length ? <span className="text-slate-400"> · {r.itemSkus.join(", ")}</span> : null}</Td>
                <Td><Badge color={r.createdBy === "ai" ? "indigo" : "gray"}>{r.createdBy === "ai" ? "AI" : r.createdBy}</Badge></Td>
                <Td>{date(r.createdAt)}</Td>
                <Td>
                  <Select value={r.status} onChange={(e) => change(r, e.target.value as ReturnStatus)} className="py-1 text-xs" aria-label="Status">
                    {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </Select>
                </Td>
                <Td>
                  {r.conversationId && (
                    <Link href={`/stores/${store.id}/inbox?c=${r.conversationId}`} className="inline-flex items-center gap-1 text-indigo-600 hover:underline">
                      <MessageSquare className="size-4" /> Chat
                    </Link>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
