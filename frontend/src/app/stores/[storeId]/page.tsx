"use client";

import { BarChart3, Clock, Headset, Mic, MessageCircle, MessagesSquare, PanelsTopLeft, RotateCcw, Sparkles, Star, Timer } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useStore } from "@/components/session";
import { UsageBar } from "@/components/settings/common";
import { Badge, ButtonLink, Card, Empty, ErrorNote, PageHeader, Spinner, Stat, STATUS_COLORS, Tabs } from "@/components/ui";
import { compact, duration, percent, timeAgo } from "@/lib/format";
import { useApi } from "@/lib/hooks";
import type { Analytics } from "@/lib/types";

const ACTION_LABELS: Record<string, string> = {
  order: "Order lookups",
  orders: "Order lists",
  products: "Product suggestions",
  sources: "Answers from your documents",
  return: "Returns started",
  verify: "Asked shopper to verify",
  handoff: "Handed to your team",
  confirmation: "Actions proposed for confirmation",
};

function DailyChart({ days }: { days: Analytics["daily"] }) {
  const max = Math.max(1, ...days.map((d) => d.conversations));
  const w = 600;
  const h = 160;
  const barW = w / Math.max(days.length, 1);
  return (
    <div>
      <svg viewBox={`0 0 ${w} ${h + 20}`} className="h-48 w-full" role="img" aria-label="Conversations per day">
        <defs>
          <linearGradient id="bar" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#7c5cf6" />
            <stop offset="1" stopColor="#bcb1ff" />
          </linearGradient>
        </defs>
        {[0.5, 1].map((t) => (
          <line key={t} x1={0} x2={w} y1={h - h * t} y2={h - h * t} stroke="#eef2f6" strokeDasharray="4 4" />
        ))}
        {days.map((d, i) => {
          const total = (d.conversations / max) * h;
          const handed = (d.handed_off / max) * h;
          const x = i * barW + barW * 0.15;
          const bw = barW * 0.7;
          return (
            <g key={d.day}>
              <title>{`${d.day}: ${d.conversations} conversations, ${d.handed_off} handed off`}</title>
              <rect x={x} y={h - total} width={bw} height={total} rx={2} fill="url(#bar)" />
              <rect x={x} y={h - handed} width={bw} height={handed} rx={2} fill="#fbbf24" />
            </g>
          );
        })}
        {days.length > 0 && (
          <>
            <text x={0} y={h + 15} fontSize={11} fill="#64748b">{days[0].day}</text>
            <text x={w} y={h + 15} fontSize={11} fill="#64748b" textAnchor="end">{days[days.length - 1].day}</text>
          </>
        )}
      </svg>
      <div className="mt-2 flex gap-4 text-xs text-slate-500">
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-brand-500" /> Conversations</span>
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-amber-400" /> Handed to a person</span>
      </div>
    </div>
  );
}

function HoursChart({ hours }: { hours: Analytics["busiestHours"] }) {
  const byHour = new Map(hours.map((h) => [h.hour, h.messages]));
  const max = Math.max(1, ...hours.map((h) => h.messages));
  return (
    <div>
      <div className="flex h-28 items-end gap-0.5">
        {Array.from({ length: 24 }, (_, hour) => {
          const n = byHour.get(hour) ?? 0;
          return (
            <div key={hour} className="flex-1" title={`${hour}:00 · ${n} messages`}>
              <div className="w-full rounded-t-sm bg-gradient-to-t from-brand-300 to-brand-500" style={{ height: `${(n / max) * 100}%`, minHeight: n ? 2 : 0 }} />
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-slate-400">
        <span>0h</span>
        <span>6h</span>
        <span>12h</span>
        <span>18h</span>
        <span>23h</span>
      </div>
    </div>
  );
}

function isoDaysAgo(days: number) {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

export default function OverviewPage() {
  const { store } = useStore();
  const [days, setDaysState] = useState<"7" | "30" | "90">("30");
  const [from, setFrom] = useState(() => isoDaysAgo(30));
  const setDays = (d: "7" | "30" | "90") => {
    setDaysState(d);
    setFrom(isoDaysAgo(Number(d)));
  };
  const { data, error } = useApi<Analytics>(`/stores/${store.id}/analytics?from=${encodeURIComponent(from)}`);
  const t = data?.totals;

  return (
    <div className="p-6 lg:p-8">
      <PageHeader
        title="Overview"
        description="How your AI assistant and team are handling support."
        actions={
          <Tabs
            value={days}
            onChange={setDays}
            options={[
              { value: "7", label: "7 days" },
              { value: "30", label: "30 days" },
              { value: "90", label: "90 days" },
            ]}
          />
        }
      />
      <ErrorNote error={error} />
      {!data || !t ? (
        !error && <Spinner />
      ) : (
        <div className="space-y-6">
          {t.conversations === 0 && (
            <div className="relative flex flex-col gap-4 overflow-hidden rounded-2xl bg-gradient-to-br from-brand-600 to-violet-600 p-5 text-white shadow-brand sm:flex-row sm:items-center sm:p-6">
              <div className="dot-grid pointer-events-none absolute inset-0 opacity-25 invert" aria-hidden />
              <span className="relative flex size-11 shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-inset ring-white/20">
                <MessageCircle className="size-5" />
              </span>
              <div className="relative min-w-0 flex-1">
                <p className="font-semibold">No conversations yet</p>
                <p className="mt-0.5 text-sm text-brand-100">
                  Install the chat widget on your website, or try the assistant yourself from{" "}
                  <Link className="font-medium text-white underline decoration-white/40 underline-offset-2 hover:decoration-white" href={`/stores/${store.id}/assistant`}>AI settings</Link>{" "}
                  (test chats are not counted here).
                </p>
              </div>
              <Link
                href={`/stores/${store.id}/widget`}
                className="relative inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-brand-700 shadow-sm transition-colors hover:bg-brand-50"
              >
                <PanelsTopLeft className="size-4" /> Install the widget
              </Link>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            <Stat icon={<MessagesSquare />} label="Conversations" value={compact(t.conversations)} hint={`${compact(t.messages)} messages`} />
            <Stat icon={<Sparkles />} label="Solved by AI" value={percent(t.aiResolutionRate)} hint={`${t.resolvedByAi} without a person`} />
            <Stat icon={<Headset />} label="Handoff rate" value={percent(t.handoffRate)} hint={`${t.handedOff} handed to your team`} />
            <Stat icon={<Star />} label="Customer rating" value={t.csatAverage ? `${t.csatAverage.toFixed(1)} / 5` : "—"} hint={`${t.csatResponses} ratings`} />
            <Stat icon={<Clock />} label="First reply by a person" value={duration(t.avgFirstResponseSeconds)} hint="After handoff, on average" />
            <Stat icon={<Timer />} label="Time to resolve" value={duration(t.avgResolutionSeconds)} hint="Closed conversations" />
            <Stat icon={<RotateCcw />} label="Returns started by AI" value={t.returnsByAi} hint={`${t.returnsCreated} returns in total`} />
            <Stat icon={<Mic />} label="Voice conversations" value={t.voiceConversations} hint={`${compact(t.inputTokens + t.outputTokens)} AI tokens used`} />
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <Card title="Conversations per day" className="lg:col-span-2">
              {data.daily.length ? <DailyChart days={data.daily} /> : <Empty icon={<BarChart3 className="size-8" />} title="No data in this period" />}
            </Card>
            <Card title="Plan usage" description={`${data.usage.plan} plan`} actions={<ButtonLink variant="secondary" href={`/stores/${store.id}/billing`}>Billing</ButtonLink>}>
              <UsageBar used={data.usage.conversationsThisMonth} limit={data.usage.limit} />
              {t.openWithTeam > 0 && (
                <p className="mt-4 text-sm text-slate-600">
                  <Link href={`/stores/${store.id}/inbox`} className="font-medium text-brand-600">{t.openWithTeam} conversations</Link> are waiting for your team.
                </p>
              )}
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <Card title="Busiest hours" description={`Shopper messages by hour (${store.timezone})`}>
              {data.busiestHours.length ? <HoursChart hours={data.busiestHours} /> : <p className="text-sm text-slate-500">No messages yet.</p>}
            </Card>
            <Card title="What the AI did">
              {data.aiActions.length ? (
                <ul className="space-y-2 text-sm">
                  {data.aiActions.map((a) => (
                    <li key={a.type} className="flex justify-between">
                      <span className="text-slate-600">{ACTION_LABELS[a.type] ?? a.type}</span>
                      <span className="font-medium tabular-nums">{a.count}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-500">Nothing yet.</p>
              )}
            </Card>
            <Card title="Recent handoffs">
              {data.recentHandoffs.length ? (
                <ul className="space-y-3 text-sm">
                  {data.recentHandoffs.map((h) => (
                    <li key={h.number}>
                      <div className="flex items-center gap-2">
                        <span className="text-slate-400">#{h.number}</span>
                        <Badge color={STATUS_COLORS[h.priority] ?? "gray"}>{h.priority}</Badge>
                        <span className="ml-auto text-xs text-slate-400">{timeAgo(h.created_at)}</span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-slate-700">{h.issue}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-500">No handoffs in this period.</p>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
