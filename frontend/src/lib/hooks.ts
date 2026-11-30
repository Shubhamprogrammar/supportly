"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";

/**
 * Loads `path` from the backend and keeps it in state. `reload()` refetches;
 * `setData` updates locally (optimistic changes, live events). `null` path = skip.
 */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<unknown>(undefined);
  const [loading, setLoading] = useState(path !== null);
  // Each load gets a number; only the latest one may update state (no stale responses).
  const latest = useRef(0);

  const reload = useCallback(async () => {
    if (path === null) return;
    const request = ++latest.current;
    setLoading(true);
    try {
      const result = await api<T>(path);
      if (latest.current === request) {
        setData(result);
        setError(undefined);
      }
    } catch (e) {
      if (latest.current === request) setError(e);
    } finally {
      if (latest.current === request) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    // Loading data from the backend when the path changes is this hook's purpose.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  return { data, error, loading, reload, setData };
}

/** Run an async action with a busy flag and error capture. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(undefined);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(undefined);
    try {
      return await fn();
    } catch (e) {
      setError(e);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, run, setError };
}
