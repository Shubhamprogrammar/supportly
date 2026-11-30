"use client";

import { ArrowLeft, MessageSquare, Sparkles } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { type FormEvent, useState } from "react";
import { useStore } from "@/components/session";
import { Badge, Button, Card, ErrorNote, Field, Input, PageHeader, Select, Spinner, StatusBadge, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import { date, timeAgo } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import type { Member, Priority, Ticket, TicketStatus } from "@/lib/types";

const TICKET_STATUSES: TicketStatus[] = ["open", "pending", "solved", "closed"];
const PRIORITIES: Priority[] = ["low", "normal", "high", "urgent"];
const SENTIMENT: Record<string, "green" | "gray" | "yellow" | "red"> = { happy: "green", calm: "gray", confused: "yellow", frustrated: "yellow", angry: "red" };

export default function TicketPage() {
  const { store } = useStore();
  const { ticketId } = useParams<{ ticketId: string }>();
  const path = `/stores/${store.id}/tickets/${ticketId}`;
  const { data: ticket, error, reload, setData } = useApi<Ticket>(path);
  const { data: team } = useApi<{ members: Member[] }>(`/stores/${store.id}/members`);
  const [tags, setTags] = useState<string | null>(null); // null: not edited, show the ticket's tags
  const [note, setNote] = useState("");
  const save = useAction();
  const addNote = useAction();

  if (error) return <div className="p-6 lg:p-8"><ErrorNote error={error} /></div>;
  if (!ticket) return <Spinner />;

  async function update(body: Record<string, unknown>) {
    const updated = await save.run(() => api<Ticket>(path, { method: "PATCH", body }));
    if (updated && ticket) setData({ ...ticket, ...updated, notes: ticket.notes, customerEmail: ticket.customerEmail, customerName: ticket.customerName, assigneeName: team?.members.find((m) => m.id === updated.assigneeId)?.name ?? null });
  }

  async function submitNote(e: FormEvent) {
    e.preventDefault();
    const ok = await addNote.run(() => api(`${path}/notes`, { body: { body: note.trim() } }));
    if (ok) {
      setNote("");
      void reload();
    }
  }

  const s = ticket.aiSummary;

  return (
    <div className="p-6 lg:p-8">
      <Link href={`/stores/${store.id}/tickets`} className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900">
        <ArrowLeft className="size-4" /> Tickets
      </Link>
      <PageHeader
        title={`#${ticket.number} ${ticket.subject}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={ticket.status} /> <StatusBadge status={ticket.priority} />
            <span>Opened {timeAgo(ticket.createdAt)} by {ticket.requestedBy === "assistant" ? "the AI" : ticket.requestedBy}</span>
            {(ticket.customerName || ticket.customerEmail) && <span>· {ticket.customerName ?? ticket.customerEmail}</span>}
          </span>
        }
        actions={
          ticket.conversationId && (
            <Link href={`/stores/${store.id}/inbox?c=${ticket.conversationId}`} className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-indigo-700">
              <MessageSquare className="size-4" /> Open conversation
            </Link>
          )
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {s && (
            <Card title={<span className="flex items-center gap-1.5"><Sparkles className="size-4 text-indigo-500" /> AI handover summary</span>}>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div className="sm:col-span-2"><dt className="text-xs font-medium text-slate-500">Issue</dt><dd className="mt-0.5 text-slate-800">{s.issue}</dd></div>
                <div className="sm:col-span-2"><dt className="text-xs font-medium text-slate-500">Already tried</dt><dd className="mt-0.5 text-slate-800">{s.attempted}</dd></div>
                <div className="sm:col-span-2"><dt className="text-xs font-medium text-slate-500">Suggested next step</dt><dd className="mt-0.5 font-medium text-slate-900">{s.next_step}</dd></div>
                <div><dt className="text-xs font-medium text-slate-500">Orders</dt><dd className="mt-0.5">{s.order_numbers.length ? s.order_numbers.map((n) => `#${n}`).join(", ") : "—"}</dd></div>
                <div><dt className="text-xs font-medium text-slate-500">Mood · Language</dt><dd className="mt-0.5 flex items-center gap-2"><Badge color={SENTIMENT[s.sentiment] ?? "gray"}>{s.sentiment}</Badge> {s.language}</dd></div>
              </dl>
            </Card>
          )}
          {ticket.reason && !s && <Card title="Reason"><p className="text-sm text-slate-700">{ticket.reason}</p></Card>}
          <Card title="Internal notes" description="Only your team sees these.">
            <ul className="space-y-3">
              {(ticket.notes ?? []).map((n) => (
                <li key={n.id} className="rounded-md bg-amber-50 px-3 py-2 text-sm">
                  <p className="chat-text text-slate-800">{n.body}</p>
                  <p className="mt-1 text-xs text-slate-500">{n.authorName ?? "Someone"} · {date(n.createdAt, true)}</p>
                </li>
              ))}
              {(ticket.notes ?? []).length === 0 && <li className="text-sm text-slate-400">No notes yet.</li>}
            </ul>
            <form onSubmit={submitNote} className="mt-4 space-y-2">
              <Textarea placeholder="Add a note for your team" maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
              <ErrorNote error={addNote.error} />
              <Button type="submit" size="sm" busy={addNote.busy} disabled={!note.trim()}>Add note</Button>
            </form>
          </Card>
        </div>
        <Card title="Details">
          <div className="space-y-4">
            <Field label="Status">
              <Select value={ticket.status} disabled={save.busy} onChange={(e) => update({ status: e.target.value })}>
                {TICKET_STATUSES.map((v) => <option key={v} value={v}>{v}</option>)}
              </Select>
            </Field>
            <Field label="Priority">
              <Select value={ticket.priority} disabled={save.busy} onChange={(e) => update({ priority: e.target.value })}>
                {PRIORITIES.map((v) => <option key={v} value={v}>{v}</option>)}
              </Select>
            </Field>
            <Field label="Assignee">
              <Select value={ticket.assigneeId ?? ""} disabled={save.busy} onChange={(e) => update({ assigneeId: e.target.value || null })}>
                <option value="">Unassigned</option>
                {team?.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </Select>
            </Field>
            <Field label="Tags" hint="Comma separated.">
              <div className="flex gap-2">
                <Input value={tags ?? ticket.tags.join(", ")} onChange={(e) => setTags(e.target.value)} />
                <Button
                  variant="secondary"
                  busy={save.busy}
                  onClick={() => update({ tags: [...new Set((tags ?? ticket.tags.join(",")).split(",").map((t) => t.trim()).filter(Boolean))].slice(0, 20) })}
                >
                  Save
                </Button>
              </div>
            </Field>
            {ticket.solvedAt && <p className="text-xs text-slate-500">Solved {date(ticket.solvedAt, true)}</p>}
            <ErrorNote error={save.error} />
          </div>
        </Card>
      </div>
    </div>
  );
}
