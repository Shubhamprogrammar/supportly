"use client";

import { Plus, Ticket as TicketIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { useSession, useStore } from "@/components/session";
import { Button, Card, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner, StatusBadge, Table, Td, Textarea, Toggle } from "@/components/ui";
import { api } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import type { Priority, Ticket, TicketStatus } from "@/lib/types";

const TICKET_STATUSES: TicketStatus[] = ["open", "pending", "solved", "closed"];
const PRIORITIES: Priority[] = ["low", "normal", "high", "urgent"];

export default function TicketsPage() {
  const { store } = useStore();
  const { user } = useSession();
  const router = useRouter();
  const [status, setStatus] = useState<TicketStatus | "">("open");
  const [priority, setPriority] = useState<Priority | "">("");
  const [mine, setMine] = useState(false);
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (priority) params.set("priority", priority);
  if (mine) params.set("assigneeId", user.id);
  const qs = params.toString();
  const { data, error } = useApi<Ticket[]>(`/stores/${store.id}/tickets${qs ? `?${qs}` : ""}`);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ subject: "", priority: "normal" as Priority, note: "" });
  const create = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const ticket = await create.run(() =>
      api<Ticket>(`/stores/${store.id}/tickets`, {
        body: { subject: form.subject.trim(), priority: form.priority, note: form.note.trim() || undefined },
      }),
    );
    if (ticket) router.push(`/stores/${store.id}/tickets/${ticket.id}`);
  }

  return (
    <div className="p-6 lg:p-8">
      <PageHeader
        title="Tickets"
        description="Created when the assistant hands a chat to your team, or by agents."
        actions={<Button onClick={() => setCreating(true)}><Plus className="size-4" /> New ticket</Button>}
      />
      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Select value={status} onChange={(e) => setStatus(e.target.value as TicketStatus | "")} className="max-w-[10rem]">
            <option value="">All statuses</option>
            {TICKET_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
          <Select value={priority} onChange={(e) => setPriority(e.target.value as Priority | "")} className="max-w-[10rem]">
            <option value="">Any priority</option>
            {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
          </Select>
          <div className="w-44"><Toggle checked={mine} onChange={setMine} label="Assigned to me" /></div>
        </div>
        <ErrorNote error={error} />
        {!data ? (
          !error && <Spinner />
        ) : (
          <Table
            head={["#", "Subject", "Priority", "Status", "Customer", "Assignee", "Created"]}
            empty={data.length === 0 && <Empty icon={<TicketIcon className="size-10" />} title="No tickets">Nothing matches these filters.</Empty>}
          >
            {data.map((t) => (
              <tr key={t.id} className="cursor-pointer hover:bg-slate-50" onClick={() => router.push(`/stores/${store.id}/tickets/${t.id}`)}>
                <Td className="font-mono text-xs text-slate-500">#{t.number}</Td>
                <Td className="max-w-md truncate font-medium text-slate-900">{t.subject}</Td>
                <Td><StatusBadge status={t.priority} /></Td>
                <Td><StatusBadge status={t.status} /></Td>
                <Td>{t.customerName ?? t.customerEmail ?? "—"}</Td>
                <Td>{t.assigneeName ?? <span className="text-slate-400">Unassigned</span>}</Td>
                <Td>{timeAgo(t.createdAt)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        title="New ticket"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreating(false)}>Cancel</Button>
            <Button form="new-ticket" type="submit" busy={create.busy}>Create</Button>
          </>
        }
      >
        <form id="new-ticket" onSubmit={submit} className="space-y-4">
          <Field label="Subject"><Input required maxLength={200} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} /></Field>
          <Field label="Priority">
            <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value as Priority })}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
            </Select>
          </Field>
          <Field label="Internal note" hint="Optional. Only your team sees notes.">
            <Textarea maxLength={4000} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </Field>
          <ErrorNote error={create.error} />
        </form>
      </Modal>
    </div>
  );
}
