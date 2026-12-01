"use client";

import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  Hand,
  Headset,
  Inbox as InboxIcon,
  Loader2,
  MessageSquareText,
  Mic,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Undo2,
} from "lucide-react";
import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import { useSession, useStore } from "@/components/session";
import { Badge, Button, cn, Empty, ErrorNote, Input, Select, Spinner, StatusBadge, Tabs, Textarea } from "@/components/ui";
import { MessageCards } from "@/components/widget/cards";
import { api } from "@/lib/api";
import { date, money, timeAgo } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import { connect } from "@/lib/realtime";
import type { CannedReply, Conversation, Customer, Member, Memory, Message, Order, Ticket } from "@/lib/types";

type Filter = "needs_human" | "ai" | "closed" | "all";

interface Detail {
  conversation: Conversation;
  customer: Customer;
  ticket: Ticket | null;
  messages: Message[];
}

/** A short two-tone chime for new handovers (no audio file needed). */
function chime() {
  try {
    const ctx = new AudioContext();
    [660, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.08, ctx.currentTime + i * 0.15);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.15 + 0.3);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.15);
      osc.stop(ctx.currentTime + i * 0.15 + 0.3);
    });
  } catch {
    /* audio blocked until the user interacts: fine */
  }
}

export default function InboxPage() {
  const { store } = useStore();
  const base = `/stores/${store.id}`;
  const [filter, setFilter] = useState<Filter>("needs_human");
  const [q, setQ] = useState("");
  const [includeTest, setIncludeTest] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const listPath = `${base}/conversations?status=${filter}${includeTest ? "&includeTest=true" : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
  const list = useApi<Conversation[]>(listPath);
  const [socket, setSocket] = useState<Socket | null>(null);
  const reloadList = useRef(list.reload);
  useEffect(() => {
    reloadList.current = list.reload;
  }, [list.reload]);

  // Open ?c=<conversationId> links (from tickets and returns).
  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get("c");
    if (c) {
      // Syncing from the URL once on load (an external source), not derived state.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelected(c);
      setFilter("all");
    }
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (selected) url.searchParams.set("c", selected);
    else url.searchParams.delete("c");
    window.history.replaceState(null, "", url);
  }, [selected]);

  // Real-time: list changes and handover alerts for this store.
  useEffect(() => {
    let s: Socket | null = null;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void reloadList.current(), 400);
    };
    api<{ token: string }>(`${base}/realtime-token`).then(({ token }) => {
      if (cancelled) return;
      s = connect("/inbox", token);
      s.on("conversation.created", refresh);
      s.on("conversation.updated", refresh);
      s.on("conversation.handoff", (c: Conversation) => {
        refresh();
        if (!c.isTest) chime();
        if (document.hidden) document.title = "(!) New handover · Inbox";
      });
      setSocket(s);
    });
    const onVisible = () => !document.hidden && (document.title = "Inbox · Supportly");
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      s?.disconnect();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [base]);

  return (
    <div className="flex h-[calc(100dvh-53px)] md:h-screen">
      <section className={cn("w-full shrink-0 flex-col border-r border-slate-900/[0.07] bg-white md:flex md:w-80", selected ? "hidden" : "flex")}>
        <div className="space-y-3 border-b border-slate-100 p-3">
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-semibold tracking-tight">Inbox</h1>
            <button onClick={() => void list.reload()} className="rounded p-1 text-slate-400 hover:bg-slate-100" title="Refresh">
              <RefreshCw className={cn("size-4", list.loading && "animate-spin")} />
            </button>
          </div>
          <Tabs
            value={filter}
            onChange={setFilter}
            options={[
              { value: "needs_human", label: "Needs you" },
              { value: "ai", label: "AI" },
              { value: "closed", label: "Closed" },
              { value: "all", label: "All" },
            ]}
          />
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-slate-400" />
            <Input className="pl-8" placeholder="Search subject or email" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-500">
            <input type="checkbox" checked={includeTest} onChange={(e) => setIncludeTest(e.target.checked)} /> Show test chats
          </label>
        </div>
        <div className="flex-1 overflow-y-auto">
          {!list.data ? (
            <Spinner />
          ) : list.data.length === 0 ? (
            <Empty icon={<InboxIcon className="size-8" />} title={filter === "needs_human" ? "Nothing needs you right now" : "No conversations"}>
              {filter === "needs_human" ? "Chats the AI hands over will appear here, with a sound." : "Conversations appear as shoppers start chatting."}
            </Empty>
          ) : (
            <ul className="divide-y divide-slate-100">
              {list.data.map((c) => (
                <li key={c.id}>
                  <button
                    onClick={() => setSelected(c.id)}
                    className={cn("relative w-full px-4 py-3 text-left transition-colors hover:bg-slate-50", selected === c.id && "bg-brand-50/70 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-brand-600")}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-slate-900">{c.customer?.name ?? c.customer?.email ?? "Visitor"}</span>
                      <span className="shrink-0 text-[11px] text-slate-400">{timeAgo(c.lastMessageAt)}</span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-slate-500">{c.subject ?? "New conversation"}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={c.status} />
                      {c.channel === "voice" && <Badge color="purple"><Mic className="mr-0.5 size-3" />Voice</Badge>}
                      {c.isTest && <Badge>Test</Badge>}
                      {c.csat && <Badge color="yellow">★ {c.csat}</Badge>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      {selected ? (
        <Thread key={selected} id={selected} socket={socket} onChanged={() => void list.reload()} onBack={() => setSelected(null)} />
      ) : (
        <div className="hidden flex-1 items-center justify-center md:flex">
          <Empty icon={<MessageSquareText className="size-10" />} title="Select a conversation">
            Read what the AI said, take over when a shopper needs a person, and hand the chat back when you&apos;re done.
          </Empty>
        </div>
      )}
    </div>
  );
}

function Thread({ id, socket, onChanged, onBack }: { id: string; socket: Socket | null; onChanged: () => void; onBack: () => void }) {
  const { store } = useStore();
  const { user } = useSession();
  const base = `/stores/${store.id}`;
  const { data, error, setData, reload } = useApi<Detail>(`${base}/conversations/${id}`);
  const [draft, setDraft] = useState("");
  const [aiTyping, setAiTyping] = useState(false);
  const action = useAction();
  const suggest = useAction();
  const canned = useApi<CannedReply[]>(`${base}/canned-replies`);
  const bottom = useRef<HTMLDivElement>(null);

  const append = useCallback(
    (m: Message) =>
      setData((d) => (d && !d.messages.some((x) => x.id === m.id) ? { ...d, messages: [...d.messages, m] } : d)),
    [setData],
  );

  useEffect(() => {
    if (!socket) return;
    socket.emit("watch", id);
    let typingTimer: ReturnType<typeof setTimeout> | undefined;
    const onMessage = (m: Message) => {
      if (m.conversationId !== id) return;
      append(m);
      if (m.role === "ai") setAiTyping(false);
    };
    const onTyping = () => {
      setAiTyping(true);
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => setAiTyping(false), 20_000);
    };
    const onUpdated = (c: Partial<Conversation> & { id: string }) => {
      if (c.id === id && c.status) setData((d) => (d ? { ...d, conversation: { ...d.conversation, ...c } } : d));
    };
    socket.on("message", onMessage);
    socket.on("typing", onTyping);
    socket.on("conversation.updated", onUpdated);
    socket.on("conversation.handoff", onUpdated);
    return () => {
      socket.emit("unwatch", id);
      socket.off("message", onMessage);
      socket.off("typing", onTyping);
      socket.off("conversation.updated", onUpdated);
      socket.off("conversation.handoff", onUpdated);
      clearTimeout(typingTimer);
    };
  }, [socket, id, append, setData]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [data?.messages.length, aiTyping]);

  if (error) return <div className="flex-1 p-6"><ErrorNote error={error} /></div>;
  if (!data) return <div className="flex-1"><Spinner /></div>;
  const { conversation, customer, ticket, messages } = data;

  async function act(path: string) {
    const updated = await action.run(() => api<Conversation>(`${base}/conversations/${id}/${path}`, { method: "POST" }));
    if (updated) {
      setData((d) => (d ? { ...d, conversation: { ...d.conversation, ...updated } } : d));
      onChanged();
    }
  }

  async function sendReply(e?: FormEvent) {
    e?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    const message = await action.run(() => api<Message>(`${base}/conversations/${id}/messages`, { body: { text } }));
    if (message) {
      setDraft("");
      append(message);
      if (conversation.status !== "human") void reload();
      onChanged();
    }
  }

  async function draftWithAi() {
    const result = await suggest.run(() => api<{ reply: string }>(`${base}/conversations/${id}/suggest-reply`, { body: draft ? { note: draft } : {} }));
    if (result) setDraft(result.reply);
  }

  const mine = conversation.assignedAgentId === user.id;

  return (
    <>
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-3 border-b border-slate-900/[0.07] bg-white px-4 py-3 md:px-5">
          <button onClick={onBack} className="-ml-1 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 md:hidden" aria-label="Back to conversations">
            <ArrowLeft className="size-4" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{conversation.subject ?? "Conversation"}</p>
            <p className="text-xs text-slate-500">
              Started {date(conversation.createdAt, true)} · {conversation.messageCount} messages
              {conversation.assignedAgentId && (mine ? " · assigned to you" : " · assigned")}
            </p>
          </div>
          <StatusBadge status={conversation.status} />
          {conversation.status === "human" ? (
            <Button size="sm" variant="secondary" busy={action.busy} onClick={() => act("release")}>
              <Bot className="size-3.5" /> Hand back to AI
            </Button>
          ) : conversation.status !== "closed" ? (
            <Button size="sm" busy={action.busy} onClick={() => act("takeover")}>
              <Hand className="size-3.5" /> Take over
            </Button>
          ) : null}
          {conversation.status !== "closed" && (
            <Button size="sm" variant="secondary" busy={action.busy} onClick={() => act("close")}>
              <CheckCircle2 className="size-3.5" /> Close
            </Button>
          )}
        </header>

        <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50 px-5 py-4">
          {messages.map((m) => (
            <InboxMessage key={m.id} message={m} />
          ))}
          {aiTyping && (
            <p className="flex items-center gap-1.5 text-xs text-slate-500"><Loader2 className="size-3 animate-spin" /> The AI is replying…</p>
          )}
          <div ref={bottom} />
        </div>

        <form onSubmit={sendReply} className="border-t border-slate-200 bg-white p-3">
          {conversation.status === "ai" && (
            <p className="mb-2 text-xs text-slate-500">The AI is handling this chat. Sending a reply takes it over.</p>
          )}
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void sendReply();
            }}
            rows={3}
            placeholder={`Reply to ${customer.name ?? "the shopper"}… (Ctrl+Enter to send)`}
          />
          <ErrorNote error={action.error ?? suggest.error} className="mt-2" />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="secondary" busy={suggest.busy} onClick={draftWithAi} title="Uses your text as a note, if you wrote one">
              <Sparkles className="size-3.5" /> Draft with AI
            </Button>
            {canned.data && canned.data.length > 0 && (
              <Select
                className="w-44 py-1.5 text-xs"
                value=""
                onChange={(e) => {
                  const reply = canned.data?.find((c) => c.id === e.target.value);
                  if (reply) setDraft((d) => (d ? `${d}\n${reply.body}` : reply.body));
                }}
                aria-label="Insert a canned reply"
              >
                <option value="">Canned replies…</option>
                {canned.data.map((c) => (
                  <option key={c.id} value={c.id}>{c.title}</option>
                ))}
              </Select>
            )}
            <Button type="submit" size="sm" className="ml-auto" busy={action.busy} disabled={!draft.trim()}>
              <Send className="size-3.5" /> Send
            </Button>
          </div>
        </form>
      </section>
      <CustomerPanel customer={customer} conversation={conversation} ticket={ticket} onSummary={(aiSummary) => setData((d) => (d ? { ...d, conversation: { ...d.conversation, aiSummary } } : d))} />
    </>
  );
}

function InboxMessage({ message: m }: { message: Message }) {
  if (m.role === "system") return <p className="text-center text-xs text-slate-500">{m.content}</p>;
  const customer = m.role === "customer";
  const label = customer ? "Shopper" : m.role === "ai" ? "AI assistant" : (m.authorName ?? "Agent");
  const noop = { onConfirm: () => undefined, onVerify: () => undefined, verified: true, busyConfirmation: null };
  return (
    <div className={cn("flex", customer ? "justify-start" : "justify-end")}>
      <div className="max-w-[75%]">
        <p className={cn("mb-0.5 flex items-center gap-1 text-[11px] text-slate-500", !customer && "justify-end")}>
          {m.role === "ai" ? <Bot className="size-3" /> : m.role === "agent" ? <Headset className="size-3" /> : null}
          {label} · {new Date(m.createdAt).toLocaleTimeString("en-IN", { timeStyle: "short" })}
        </p>
        <div
          className={cn(
            "chat-text rounded-2xl px-3.5 py-2 text-sm",
            customer ? "rounded-tl-sm bg-white ring-1 ring-slate-200" : m.role === "ai" ? "rounded-tr-sm bg-brand-50 text-slate-900 ring-1 ring-brand-100" : "rounded-tr-sm bg-brand-600 text-white",
          )}
        >
          {m.content}
        </div>
        {m.cards.length > 0 && (
          <div style={{ ["--brand" as string]: "#4f46e5" }} className="opacity-90">
            <MessageCards cards={m.cards.filter((c) => c.type !== "verify")} actions={noop} />
          </div>
        )}
      </div>
    </div>
  );
}

function CustomerPanel({
  customer,
  conversation,
  ticket,
  onSummary,
}: {
  customer: Customer;
  conversation: Conversation;
  ticket: Ticket | null;
  onSummary: (s: Conversation["aiSummary"]) => void;
}) {
  const { store } = useStore();
  const base = `/stores/${store.id}`;
  const detail = useApi<{ orders: Order[]; memories: Memory[] | null }>(`${base}/customers/${customer.id}`);
  const members = useApi<{ members: Member[] }>(`${base}/members`);
  const refresh = useAction();
  const summary = conversation.aiSummary;
  const memberName = useMemo(() => members.data?.members.find((m) => m.id === conversation.assignedAgentId)?.name, [members.data, conversation.assignedAgentId]);

  return (
    <aside className="hidden w-80 shrink-0 overflow-y-auto border-l border-slate-200 bg-white xl:block">
      <div className="border-b border-slate-100 p-4">
        <p className="text-sm font-semibold">{customer.name ?? "Visitor"}</p>
        <p className="text-xs text-slate-500">{customer.email ?? "No email yet"}</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {customer.verified ? <Badge color="green"><ShieldCheck className="mr-0.5 size-3" />Verified</Badge> : <Badge>Not verified</Badge>}
          {memberName && <Badge color="blue">Agent: {memberName}</Badge>}
        </div>
        <Link href={`${base}/customers/${customer.id}`} className="mt-2 inline-block text-xs font-medium text-brand-600">Customer profile →</Link>
      </div>

      <div className="border-b border-slate-100 p-4">
        <div className="mb-2 flex items-center justify-between">
          <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500"><Sparkles className="size-3.5" /> AI summary</p>
          <button
            className="text-xs text-brand-600 disabled:text-slate-400"
            disabled={refresh.busy}
            onClick={async () => {
              const s = await refresh.run(() => api<Conversation["aiSummary"]>(`${base}/conversations/${conversation.id}/summary`, { method: "POST" }));
              if (s) onSummary(s);
            }}
          >
            {refresh.busy ? "Updating…" : summary ? "Refresh" : "Summarise"}
          </button>
        </div>
        {summary ? (
          <dl className="space-y-2 text-xs">
            <div><dt className="font-medium text-slate-700">Needs</dt><dd className="text-slate-600">{summary.issue}</dd></div>
            <div><dt className="font-medium text-slate-700">Already tried</dt><dd className="text-slate-600">{summary.attempted}</dd></div>
            <div><dt className="font-medium text-slate-700">Do next</dt><dd className="text-slate-600">{summary.next_step}</dd></div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              <Badge color={summary.sentiment === "angry" || summary.sentiment === "frustrated" ? "red" : "gray"}>Mood: {summary.sentiment}</Badge>
              <Badge>{summary.language}</Badge>
              {summary.order_numbers.map((n) => <Badge key={n} color="blue">#{n}</Badge>)}
            </div>
          </dl>
        ) : (
          <p className="text-xs text-slate-500">Written automatically when the AI hands the chat over.</p>
        )}
        <ErrorNote error={refresh.error} className="mt-2" />
      </div>

      {ticket && (
        <div className="border-b border-slate-100 p-4">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Ticket</p>
          <Link href={`${base}/tickets/${ticket.id}`} className="text-sm font-medium text-brand-600">#{ticket.number} {ticket.subject}</Link>
          <div className="mt-1.5 flex gap-1.5"><StatusBadge status={ticket.status} /><StatusBadge status={ticket.priority} /></div>
        </div>
      )}

      <div className="border-b border-slate-100 p-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Orders</p>
        {!detail.data ? (
          <Loader2 className="size-4 animate-spin text-slate-400" />
        ) : detail.data.orders.length === 0 ? (
          <p className="text-xs text-slate-500">{customer.email ? "No orders with this email." : "Unknown until the shopper verifies."}</p>
        ) : (
          <ul className="space-y-2">
            {detail.data.orders.slice(0, 6).map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-2 text-xs">
                <Link href={`${base}/orders?q=${o.orderNumber}`} className="font-medium text-slate-800 hover:text-brand-600">#{o.orderNumber}</Link>
                <span className="text-slate-500">{money(o.total, o.currency)}</span>
                <StatusBadge status={o.status} />
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="p-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">What the AI remembers</p>
        {detail.data?.memories === null ? (
          <p className="text-xs text-slate-500">Unavailable right now.</p>
        ) : detail.data?.memories?.length ? (
          <ul className="list-disc space-y-1 pl-4 text-xs text-slate-600">
            {detail.data.memories.slice(0, 8).map((m) => <li key={m.id}>{m.content}</li>)}
          </ul>
        ) : (
          <p className="text-xs text-slate-500">Nothing yet.</p>
        )}
        {conversation.status !== "closed" && conversation.handedOffAt && (
          <p className="mt-4 flex items-center gap-1 text-[11px] text-slate-400"><Undo2 className="size-3" /> Handed over {timeAgo(conversation.handedOffAt)}</p>
        )}
      </div>
    </aside>
  );
}
