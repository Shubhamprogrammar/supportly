"use client";

import { useRouter } from "next/navigation";
import { createContext, type ReactNode, useContext, useEffect } from "react";
import { useApi } from "@/lib/hooks";
import type { Store, User } from "@/lib/types";
import { Spinner } from "./ui";

const SessionContext = createContext<{ user: User; reload: () => Promise<void> } | null>(null);

/** Loads the signed-in user; sends visitors who aren't signed in to /login. */
export function RequireSession({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { data, error, reload } = useApi<{ user: User }>("/auth/me");
  useEffect(() => {
    if (error) router.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
  }, [error, router]);
  if (!data) return <Spinner />;
  return <SessionContext.Provider value={{ user: data.user, reload }}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession outside RequireSession");
  return value;
}

const StoreContext = createContext<{ store: Store; reload: () => Promise<void>; setStore: (s: Store) => void } | null>(null);

export function StoreProvider({ value, children }: { value: { store: Store; reload: () => Promise<void>; setStore: (s: Store) => void }; children: ReactNode }) {
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

/** The current store (inside /stores/[storeId]). */
export function useStore() {
  const value = useContext(StoreContext);
  if (!value) throw new Error("useStore outside StoreProvider");
  return value;
}

export function canAdmin(store: Store) {
  return store.role === "owner" || store.role === "admin";
}
