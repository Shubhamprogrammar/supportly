"use client";

import { useParams } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Chat, tokenKey } from "@/components/widget/chat";

type Identity = { email: string; name?: string; hash: string };

/**
 * The widget's chat panel, loaded in an iframe by /widget/loader.js on a store's site.
 * The host page can pass a signed identity (window.SupportWidget.identity); the
 * loader forwards it here with postMessage. After the host site's sign-out it passes
 * `reset`, and the saved session is forgotten before the chat starts.
 */
export default function WidgetPage() {
  const { key } = useParams<{ key: string }>();
  // null while rendering on the server; then whether we're inside the loader's iframe.
  const embedded = useSyncExternalStore(
    () => () => undefined,
    () => window.parent !== window,
    () => null,
  );
  const [identity, setIdentity] = useState<Identity | null | undefined>(undefined);

  useEffect(() => {
    if (window.parent === window) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent || event.data?.type !== "supportly:config") return;
      if (event.data.reset === true) {
        try {
          localStorage.removeItem(tokenKey(key));
        } catch {
          // storage blocked: nothing saved to forget
        }
      }
      const id = event.data.identity;
      setIdentity(id && typeof id.email === "string" && typeof id.hash === "string" ? id : null);
    };
    window.addEventListener("message", onMessage);
    window.parent.postMessage({ type: "supportly:ready" }, "*");
    const fallback = setTimeout(() => setIdentity((v) => (v === undefined ? null : v)), 800);
    return () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(fallback);
    };
  }, [key]);

  if (embedded === null) return null;
  return (
    <div className="h-screen">
      <Chat
        widgetKey={key}
        identity={embedded ? identity : null}
        waitForIdentity
        onClose={embedded ? () => window.parent.postMessage({ type: "supportly:close" }, "*") : undefined}
      />
    </div>
  );
}
