"use client";

import { RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { useStore } from "@/components/session";
import { Button, ErrorNote, Spinner } from "@/components/ui";
import { api } from "@/lib/api";
import { Chat } from "./chat";

/**
 * "Test your assistant": the real widget, as a verified test shopper. Test chats
 * don't count towards the plan and are hidden from the inbox and analytics by default.
 */
export function Playground() {
  const { store } = useStore();
  const [session, setSession] = useState<{ token: string; widgetKey: string } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api<{ token: string; widgetKey: string }>(`/stores/${store.id}/playground`, { method: "POST" }).then(
      (s) => !cancelled && setSession(s),
      (e) => !cancelled && setError(e),
    );
    return () => {
      cancelled = true;
    };
  }, [store.id, round]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs text-slate-500">
        <span>You are chatting as a verified test shopper (test@example.com).</span>
        <Button size="sm" variant="ghost" onClick={() => setRound((r) => r + 1)}>
          <RotateCcw className="size-3.5" /> Restart
        </Button>
      </div>
      <ErrorNote error={error} />
      <div className="h-[560px] overflow-hidden rounded-xl ring-1 ring-slate-200">
        {session ? <Chat key={`${session.token}-${round}`} widgetKey={session.widgetKey} playgroundToken={session.token} /> : <Spinner />}
      </div>
    </div>
  );
}
