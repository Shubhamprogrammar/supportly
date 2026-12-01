"use client";

import { Headset, Loader2, Mic, MicOff, Send, ShieldCheck, Star, X } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import { api, ApiError, errorMessage, stream } from "@/lib/api";
import { connect, voiceUrl } from "@/lib/realtime";
import type { Conversation, ConversationStatus, Message, WidgetSettings } from "@/lib/types";
import { MessageCards } from "./cards";

interface PublicConfig {
  storeName: string;
  assistantName: string;
  greeting: string;
  handoffEnabled: boolean;
  widget: WidgetSettings;
}

interface SessionResponse {
  token: string;
  customer: { id: string; name: string | null; verified: boolean; email: string | null };
  store: PublicConfig;
  conversation: (Conversation & { messages: Message[] }) | null;
}

type Identity = { email: string; name?: string; hash: string };

const STATUS_NOTE: Partial<Record<ConversationStatus, string>> = {
  waiting_human: "Waiting for a member of our team…",
  human: "You're chatting with our team",
};

/** Where the widget keeps the shopper's session token (the widget's own origin). */
export const tokenKey = (widgetKey: string) => `supportly:${widgetKey}`;

/**
 * The shopper's chat. Used inside the embeddable widget page (iframe) and the
 * dashboard's "Test your assistant" panel (`playgroundToken`, nothing stored).
 */
export function Chat({
  widgetKey,
  playgroundToken,
  identity,
  waitForIdentity = false,
  onClose,
}: {
  widgetKey: string;
  playgroundToken?: string;
  identity?: Identity | null;
  /** Embedded on a store's site: give the host page a moment to pass a signed identity. */
  waitForIdentity?: boolean;
  onClose?: () => void;
}) {
  const [session, setSession] = useState<SessionResponse | null>(null);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState<string | null>(null);
  const [toolNote, setToolNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [busyConfirmation, setBusyConfirmation] = useState<string | null>(null);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [rated, setRated] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const tokenRef = useRef<string | null>(null);

  const addMessages = useCallback((incoming: Message[]) => {
    setMessages((current) => {
      const ids = new Set(current.map((m) => m.id));
      const fresh = incoming.filter((m) => !ids.has(m.id));
      return fresh.length ? [...current, ...fresh] : current;
    });
  }, []);

  // --- session -----------------------------------------------------------------------

  useEffect(() => {
    if (waitForIdentity && identity === undefined) return; // the host page hasn't answered yet
    let cancelled = false;
    (async () => {
      try {
        const stored = playgroundToken ?? localStorage.getItem(tokenKey(widgetKey)) ?? undefined;
        const result = await api<SessionResponse>("/v1/widget/session", {
          body: { widgetKey, token: stored, ...(identity ? { identity } : {}) },
        });
        if (cancelled) return;
        if (!playgroundToken) localStorage.setItem(tokenKey(widgetKey), result.token);
        tokenRef.current = result.token;
        setSession(result);
        if (result.conversation) {
          const { messages: history, ...conv } = result.conversation;
          setConversation(conv);
          setMessages(history);
        }
      } catch (e) {
        if (!cancelled) setError(errorMessage(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [widgetKey, playgroundToken, identity, waitForIdentity]);

  // --- live updates (agent replies, status changes, voice turns) ----------------------

  useEffect(() => {
    if (!session) return;
    const socket = connect("/widget", session.token);
    socketRef.current = socket;
    socket.on("message", (m: Message) => addMessages([m]));
    socket.on("status", (s: { status: ConversationStatus }) => setConversation((c) => (c ? { ...c, status: s.status } : c)));
    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [session, addMessages]);

  useEffect(() => {
    if (conversation?.id) socketRef.current?.emit("join", conversation.id);
  }, [conversation?.id, session]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages, streaming]);

  const token = session?.token ?? "";

  async function ensureConversation(): Promise<string> {
    if (conversation && conversation.status !== "closed") return conversation.id;
    if (conversation) return conversation.id; // a closed chat reopens on the next message
    const created = await api<Conversation & { messages: Message[] }>("/v1/widget/conversations", { body: { channel: "chat" }, token });
    const { messages: history, ...conv } = created;
    setConversation(conv);
    addMessages(history);
    socketRef.current?.emit("join", conv.id);
    return conv.id;
  }

  // --- sending -----------------------------------------------------------------------

  async function send(text: string) {
    if (!text.trim() || sending) return;
    setSending(true);
    setError(null);
    setDraft("");
    try {
      const id = await ensureConversation();
      let partial = "";
      await stream(
        `/v1/widget/conversations/${id}/messages`,
        { text },
        (event) => {
          if (event.type === "message") {
            const m = event.message as Message;
            if (m.role === "ai") {
              partial = "";
              setStreaming(null);
              setToolNote(null);
            }
            addMessages([m]);
          } else if (event.type === "delta") {
            partial += event.text as string;
            setStreaming(partial);
          } else if (event.type === "tool") {
            setToolNote(event.status === "started" ? toolLabel(event.tool as string) : null);
          } else if (event.type === "status") {
            setConversation((c) => (c ? { ...c, status: event.status as ConversationStatus } : c));
          } else if (event.type === "error") {
            setError(event.message as string);
          }
        },
        { token },
      );
      setConversation((c) => (c && c.status === "closed" ? { ...c, status: "ai" } : c));
    } catch (e) {
      setError(e instanceof ApiError && e.code === "plan_limit_reached" ? e.message : errorMessage(e));
      setDraft(text);
    } finally {
      setStreaming(null);
      setToolNote(null);
      setSending(false);
    }
  }

  async function askForPerson() {
    if (!conversation) await ensureConversation();
    const id = conversation?.id ?? (await ensureConversation());
    setSending(true);
    try {
      await stream(`/v1/widget/conversations/${id}/handoff`, {}, (event) => {
        if (event.type === "status") setConversation((c) => (c ? { ...c, status: event.status as ConversationStatus } : c));
        if (event.type === "message") addMessages([event.message as Message]);
      }, { token });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSending(false);
    }
  }

  async function decide(confirmationId: string, decision: "approve" | "reject") {
    if (!conversation) return;
    setBusyConfirmation(confirmationId);
    try {
      const result = await api<{ message: Message }>(`/v1/widget/conversations/${conversation.id}/confirmations/${confirmationId}`, {
        body: { decision },
        token,
      });
      const state = decision === "reject" ? "rejected" : "approved";
      setMessages((ms) =>
        ms.map((m) => ({ ...m, cards: m.cards.map((c) => (c.confirmationId === confirmationId ? { ...c, state } : c)) })),
      );
      addMessages([result.message]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusyConfirmation(null);
    }
  }

  async function rate(score: number) {
    if (!conversation) return;
    setRated(true);
    await api(`/v1/widget/conversations/${conversation.id}/rating`, { body: { score }, token }).catch(() => undefined);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void send(draft);
  }

  // --- render ------------------------------------------------------------------------

  const brand = session?.store.widget.color ?? "#4f46e5";
  const status = conversation?.status ?? "ai";

  if (!session) {
    return (
      <div className="flex h-full items-center justify-center bg-white text-sm text-slate-500">
        {error ? <p className="px-6 text-center text-red-600">{error}</p> : <Loader2 className="size-5 animate-spin" />}
      </div>
    );
  }

  return (
    <div className="relative flex h-full flex-col bg-slate-50" style={{ ["--brand" as string]: brand }}>
      <header className="flex items-center gap-3 px-4 py-3 text-white" style={{ background: brand }}>
        <div className="flex size-9 items-center justify-center rounded-full bg-white/20 text-sm font-semibold">
          {session.store.assistantName.slice(0, 1)}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{session.store.assistantName}</p>
          <p className="truncate text-xs text-white/80">{STATUS_NOTE[status] ?? `${session.store.storeName} · AI assistant`}</p>
        </div>
        {session.customer.verified && (
          <span className="flex items-center gap-1 rounded-full bg-white/20 px-2 py-0.5 text-[11px]" title={session.customer.email ?? undefined}>
            <ShieldCheck className="size-3" /> Verified
          </span>
        )}
        {onClose && (
          <button onClick={onClose} className="rounded p-1 hover:bg-white/20" aria-label="Close chat">
            <X className="size-4" />
          </button>
        )}
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto px-3 py-4" aria-live="polite">
        {messages.length === 0 && (
          <Bubble role="ai" content={session.store.greeting || `Hi! I'm ${session.store.assistantName}. How can I help?`} />
        )}
        {messages.map((m) => (
          <div key={m.id}>
            <Bubble role={m.role} content={m.content} authorName={m.authorName} />
            {m.cards.length > 0 && (
              <div className="ml-0 max-w-[88%]">
                <MessageCards
                  cards={m.cards}
                  actions={{ onConfirm: decide, onVerify: () => setVerifyOpen(true), verified: session.customer.verified, busyConfirmation }}
                />
              </div>
            )}
          </div>
        ))}
        {streaming !== null && <Bubble role="ai" content={streaming || "…"} />}
        {sending && streaming === null && (
          <p className="flex items-center gap-1.5 pl-1 text-xs text-slate-500">
            <Loader2 className="size-3 animate-spin" /> {toolNote ?? "Typing"}…
          </p>
        )}
        {status === "closed" && !rated && conversation && (
          <div className="rounded-lg bg-white p-3 text-center text-xs text-slate-600 ring-1 ring-slate-200">
            How did we do?
            <div className="mt-1 flex justify-center gap-1">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} onClick={() => rate(n)} aria-label={`${n} stars`} className="text-amber-400 hover:scale-110">
                  <Star className="size-5" />
                </button>
              ))}
            </div>
          </div>
        )}
        {rated && <p className="text-center text-xs text-slate-500">Thanks for your feedback!</p>}
        <div ref={bottomRef} />
      </div>

      {error && <p className="mx-3 mb-2 rounded-md bg-red-50 px-3 py-2 text-xs text-red-700" role="alert">{error}</p>}

      <div className="border-t border-slate-200 bg-white px-3 pb-3 pt-2">
        <div className="mb-2 flex flex-wrap gap-1.5">
          {!session.customer.verified && (
            <Chip onClick={() => setVerifyOpen(true)}>
              <ShieldCheck className="size-3" /> Verify to see orders
            </Chip>
          )}
          {session.store.handoffEnabled && status === "ai" && messages.length > 1 && (
            <Chip onClick={askForPerson} disabled={sending}>
              <Headset className="size-3" /> Talk to a person
            </Chip>
          )}
        </div>
        <form onSubmit={submit} className="flex items-end gap-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send(draft);
              }
            }}
            rows={1}
            maxLength={4000}
            placeholder="Type your message…"
            aria-label="Message"
            className="max-h-28 min-h-10 flex-1 resize-none rounded-lg border-0 bg-slate-100 px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[var(--brand)]"
          />
          {session.store.widget.voiceEnabled && status === "ai" && (
            <VoiceButton
              token={token}
              ensureConversation={ensureConversation}
              onTranscript={() => setError(null)}
              onStreaming={setStreaming}
              onError={setError}
            />
          )}
          <button
            type="submit"
            disabled={!draft.trim() || sending}
            aria-label="Send"
            className="flex size-10 items-center justify-center rounded-lg text-white disabled:opacity-40"
            style={{ background: brand }}
          >
            <Send className="size-4" />
          </button>
        </form>
        <p className="mt-2 text-center text-[10px] text-slate-400">AI assistant · may make mistakes · Powered by Supportly</p>
      </div>

      {verifyOpen && (
        <VerifyDialog
          token={token}
          onClose={() => setVerifyOpen(false)}
          onVerified={(customer) => {
            setSession((s) => (s ? { ...s, customer: { ...s.customer, ...customer } } : s));
            setVerifyOpen(false);
            if (conversation) void send("I've verified my identity.");
          }}
        />
      )}
    </div>
  );
}

function toolLabel(tool: string) {
  return (
    {
      search_knowledge_base: "Checking our policies",
      search_products: "Searching products",
      get_order_status: "Looking up your order",
      list_my_orders: "Looking up your orders",
      check_return_eligibility: "Checking return eligibility",
      start_return: "Preparing your return",
      cancel_order: "Preparing the cancellation",
      handoff_to_human: "Connecting you with our team",
    }[tool] ?? "Working on it"
  );
}

function Chip({ children, onClick, disabled }: { children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function Bubble({ role, content, authorName }: { role: Message["role"]; content: string; authorName?: string }) {
  if (role === "system") {
    return <p className="mx-auto max-w-[85%] text-center text-xs text-slate-500">{content}</p>;
  }
  const mine = role === "customer";
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div className="max-w-[85%]">
        {role === "agent" && <p className="mb-0.5 pl-1 text-[11px] font-medium text-slate-500">{authorName ?? "Support"}</p>}
        <div
          className={`chat-text rounded-2xl px-3.5 py-2 text-sm ${
            mine ? "rounded-br-sm text-white" : role === "agent" ? "rounded-bl-sm bg-amber-50 text-slate-900 ring-1 ring-amber-200" : "rounded-bl-sm bg-white text-slate-900 ring-1 ring-slate-200"
          }`}
          style={mine ? { background: "var(--brand)" } : undefined}
        >
          {content}
        </div>
      </div>
    </div>
  );
}

// --- identity verification (order number + email → one-time code) ----------------------

function VerifyDialog({
  token,
  onClose,
  onVerified,
}: {
  token: string;
  onClose: () => void;
  onVerified: (customer: SessionResponse["customer"]) => void;
}) {
  const [step, setStep] = useState<"details" | "code">("details");
  const [orderNumber, setOrderNumber] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [devCode, setDevCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ email: string; devCode?: string }>("/v1/widget/verify/start", { body: { orderNumber, email }, token });
      setSentTo(r.email);
      setDevCode(r.devCode ?? null);
      setStep("code");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ customer: SessionResponse["customer"] }>("/v1/widget/verify/confirm", { body: { code }, token });
      onVerified(r.customer);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const input = "w-full rounded-lg border-0 bg-slate-100 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[var(--brand)]";
  return (
    <div className="absolute inset-0 z-10 flex items-end bg-slate-900/30" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full rounded-t-2xl bg-white p-4 shadow-xl" role="dialog" aria-label="Verify your identity">
        <div className="mb-3 flex items-center justify-between">
          <p className="flex items-center gap-1.5 text-sm font-semibold"><ShieldCheck className="size-4" /> Verify it&apos;s you</p>
          <button onClick={onClose} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-slate-100"><X className="size-4" /></button>
        </div>
        {step === "details" ? (
          <form onSubmit={start} className="space-y-2.5">
            <p className="text-xs text-slate-500">To keep your orders private, enter one of your order numbers and the email you used. We&apos;ll email you a code.</p>
            <input className={input} required placeholder="Order number, e.g. 1042" value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} />
            <input className={input} required type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
            {error && <p className="text-xs text-red-600">{error}</p>}
            <button disabled={busy} className="w-full rounded-lg bg-[var(--brand)] py-2 text-sm font-medium text-white disabled:opacity-60">{busy ? "Sending…" : "Send code"}</button>
          </form>
        ) : (
          <form onSubmit={confirm} className="space-y-2.5">
            <p className="text-xs text-slate-500">Enter the 6-digit code we sent to {sentTo}.</p>
            {devCode && <p className="rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-800">Development: email isn&apos;t set up, your code is <b>{devCode}</b></p>}
            <input className={`${input} tracking-[0.4em]`} required inputMode="numeric" pattern="\d{6}" maxLength={6} autoFocus placeholder="••••••" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
            {error && <p className="text-xs text-red-600">{error}</p>}
            <button disabled={busy} className="w-full rounded-lg bg-[var(--brand)] py-2 text-sm font-medium text-white disabled:opacity-60">{busy ? "Checking…" : "Verify"}</button>
            <button type="button" onClick={() => setStep("details")} className="w-full text-xs text-slate-500">Use a different order or email</button>
          </form>
        )}
      </div>
    </div>
  );
}

// --- voice (push to talk) ---------------------------------------------------------------

/**
 * Hold to talk. Streams WebM audio to the voice proxy; the reply streams back as
 * text (shown while it's written) and MP3 audio (played when complete). Finished
 * turns arrive as normal messages over the widget socket.
 */
function VoiceButton({
  token,
  ensureConversation,
  onStreaming,
  onTranscript,
  onError,
}: {
  token: string;
  ensureConversation: () => Promise<string>;
  onStreaming: (text: string | null) => void;
  onTranscript: (text: string) => void;
  onError: (message: string | null) => void;
}) {
  const [state, setState] = useState<"idle" | "connecting" | "recording" | "thinking">("idle");
  const ws = useRef<WebSocket | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const audio = useRef<Blob[]>([]);
  const reply = useRef("");

  useEffect(() => () => {
    ws.current?.close();
    recorder.current?.stream.getTracks().forEach((t) => t.stop());
  }, []);

  async function open(): Promise<WebSocket> {
    if (ws.current && ws.current.readyState === WebSocket.OPEN) return ws.current;
    const conversationId = await ensureConversation();
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(voiceUrl(token, conversationId));
      socket.binaryType = "blob";
      socket.onopen = () => socket.send(JSON.stringify({ type: "session.start", input_format: "webm", output_format: "mp3" }));
      socket.onmessage = (event) => {
        if (event.data instanceof Blob) {
          audio.current.push(event.data);
          return;
        }
        const msg = JSON.parse(event.data as string);
        switch (msg.type) {
          case "session.ready":
            resolve(socket);
            break;
          case "transcript.done":
            onTranscript(msg.text);
            break;
          case "response.started":
            reply.current = "";
            audio.current = [];
            break;
          case "response.text.delta":
            reply.current += msg.text;
            onStreaming(reply.current);
            break;
          case "response.audio.done":
            if (audio.current.length) void new Audio(URL.createObjectURL(new Blob(audio.current, { type: "audio/mpeg" }))).play().catch(() => undefined);
            break;
          case "response.done":
          case "response.cancelled":
            onStreaming(null);
            setState("idle");
            break;
          case "error":
            onError(msg.message);
            onStreaming(null);
            setState("idle");
            if (msg.fatal) reject(new Error(msg.message));
            break;
        }
      };
      socket.onerror = () => reject(new Error("Voice is unavailable right now."));
      socket.onclose = () => {
        ws.current = null;
        setState((s) => (s === "connecting" ? "idle" : s));
      };
      ws.current = socket;
    });
  }

  async function start() {
    onError(null);
    setState("connecting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const socket = await open();
      const rec = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : undefined });
      rec.ondataavailable = async (e) => {
        if (e.data.size && socket.readyState === WebSocket.OPEN) socket.send(await e.data.arrayBuffer());
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        // Send speech.end after the last chunk has been delivered.
        setTimeout(() => socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify({ type: "speech.end" })), 150);
      };
      socket.send(JSON.stringify({ type: "speech.start" }));
      rec.start(250);
      recorder.current = rec;
      setState("recording");
    } catch (e) {
      onError(e instanceof DOMException ? "Microphone access was blocked." : errorMessage(e));
      setState("idle");
    }
  }

  function stop() {
    if (recorder.current && recorder.current.state === "recording") {
      recorder.current.stop();
      setState("thinking");
    }
  }

  return (
    <button
      type="button"
      onPointerDown={() => state === "idle" && void start()}
      onPointerUp={stop}
      onPointerLeave={stop}
      aria-label={state === "recording" ? "Release to send" : "Hold to talk"}
      title="Hold to talk"
      className={`flex size-10 items-center justify-center rounded-lg ${state === "recording" ? "animate-pulse bg-red-500 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}
    >
      {state === "connecting" || state === "thinking" ? <Loader2 className="size-4 animate-spin" /> : state === "recording" ? <MicOff className="size-4" /> : <Mic className="size-4" />}
    </button>
  );
}
