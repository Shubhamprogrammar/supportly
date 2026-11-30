"use client";

import { UsersRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useStore } from "@/components/session";
import { Badge, Card, Empty, ErrorNote, Input, PageHeader, Spinner, Table, Td } from "@/components/ui";
import { date, timeAgo } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Customer } from "@/lib/types";

export default function CustomersPage() {
  const { store } = useStore();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const { data, error } = useApi<Customer[]>(`/stores/${store.id}/customers${query ? `?q=${encodeURIComponent(query)}` : ""}`);

  return (
    <div className="p-6 lg:p-8">
      <PageHeader title="Customers" description="Shoppers from your orders and everyone who has chatted with the assistant." />
      <Card>
        <Input placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} className="mb-4 max-w-sm" />
        <ErrorNote error={error} />
        {!data ? (
          !error && <Spinner />
        ) : (
          <Table
            head={["Name", "Email", "Identity", "Last seen", "Since"]}
            empty={data.length === 0 && <Empty icon={<UsersRound className="size-10" />} title="No customers">{query ? "Nothing matches your search." : "Customers appear when orders are imported or shoppers start chatting."}</Empty>}
          >
            {data.map((c) => (
              <tr key={c.id} className="cursor-pointer hover:bg-slate-50" onClick={() => router.push(`/stores/${store.id}/customers/${c.id}`)}>
                <Td className="font-medium text-slate-900">{c.name ?? <span className="text-slate-400">Anonymous visitor</span>}</Td>
                <Td>{c.email ?? "—"}</Td>
                <Td>{c.verified ? <Badge color="green">Verified</Badge> : <Badge>Not verified</Badge>}</Td>
                <Td>{c.lastSeenAt ? timeAgo(c.lastSeenAt) : "—"}</Td>
                <Td>{date(c.createdAt)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
