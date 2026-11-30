"use client";

import { io, type Socket } from "socket.io-client";

const URL = process.env.NEXT_PUBLIC_REALTIME_URL ?? "http://localhost:4000";

/** A Socket.IO connection to the backend's `/inbox` or `/widget` namespace. */
export function connect(namespace: "/inbox" | "/widget", token: string): Socket {
  return io(`${URL}${namespace}`, { auth: { token }, transports: ["websocket"], reconnectionDelayMax: 10_000 });
}

/** WebSocket URL for the widget's voice proxy. */
export function voiceUrl(token: string, conversationId: string) {
  const base = URL.replace(/^http/, "ws");
  return `${base}/v1/widget/voice?token=${encodeURIComponent(token)}&conversation=${conversationId}`;
}
