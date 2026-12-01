"use client";

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from "react";

/** One cart line. Price and title are for display; the server re-prices every order. */
export interface CartLine {
  sku: string;
  title: string;
  price: number;
  category: string | null;
  quantity: number;
}

const KEY = "storefront.cart";
const MAX_QUANTITY = 10;
const EMPTY: CartLine[] = [];

// The cart lives in localStorage; this tiny store lets components subscribe to it.
const listeners = new Set<() => void>();
let cached: { raw: string | null; lines: CartLine[] } = { raw: null, lines: EMPTY };

function read(): CartLine[] {
  const raw = window.localStorage.getItem(KEY);
  if (raw === cached.raw) return cached.lines;
  let lines: CartLine[] = EMPTY;
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) lines = parsed.filter((l): l is CartLine => typeof l?.sku === "string" && Number.isInteger(l?.quantity));
  } catch {
    // a corrupt cart starts empty
  }
  cached = { raw, lines };
  return lines;
}

function write(lines: CartLine[]) {
  window.localStorage.setItem(KEY, JSON.stringify(lines));
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => e.key === KEY && listener(); // other tabs
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

interface CartApi {
  lines: CartLine[];
  count: number;
  subtotal: number;
  add: (line: Omit<CartLine, "quantity">, quantity: number) => void;
  setQuantity: (sku: string, quantity: number) => void;
  remove: (sku: string) => void;
  clear: () => void;
}

const CartContext = createContext<CartApi | null>(null);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const lines = useSyncExternalStore(subscribe, read, () => EMPTY);

  const add = useCallback((line: Omit<CartLine, "quantity">, quantity: number) => {
    const current = read();
    const existing = current.find((l) => l.sku === line.sku);
    const next = existing
      ? current.map((l) => (l.sku === line.sku ? { ...l, ...line, quantity: Math.min(MAX_QUANTITY, l.quantity + quantity) } : l))
      : [...current, { ...line, quantity: Math.min(MAX_QUANTITY, quantity) }];
    write(next);
  }, []);
  const setQuantity = useCallback((sku: string, quantity: number) => {
    write(read().map((l) => (l.sku === sku ? { ...l, quantity: Math.max(1, Math.min(MAX_QUANTITY, quantity)) } : l)));
  }, []);
  const remove = useCallback((sku: string) => write(read().filter((l) => l.sku !== sku)), []);
  const clear = useCallback(() => write([]), []);

  const value = useMemo<CartApi>(
    () => ({
      lines,
      count: lines.reduce((n, l) => n + l.quantity, 0),
      subtotal: lines.reduce((n, l) => n + l.price * l.quantity, 0),
      add,
      setQuantity,
      remove,
      clear,
    }),
    [lines, add, setQuantity, remove, clear],
  );
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartApi {
  const cart = useContext(CartContext);
  if (!cart) throw new Error("useCart() outside <CartProvider>");
  return cart;
}

export { MAX_QUANTITY };
