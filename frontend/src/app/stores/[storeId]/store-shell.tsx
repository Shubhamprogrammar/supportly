"use client";

import {
  BarChart3,
  BookOpen,
  Bot,
  ChevronsUpDown,
  CreditCard,
  Inbox,
  LogOut,
  Menu,
  Package,
  PanelsTopLeft,
  Plug,
  RotateCcw,
  Settings,
  ShoppingBag,
  Ticket,
  Users,
  UsersRound,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/brand";
import { canAdmin, StoreProvider, useSession } from "@/components/session";
import { cn, ErrorNote, Spinner } from "@/components/ui";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { Store } from "@/lib/types";

const NAV = [
  { section: "Support" },
  { href: "inbox", label: "Inbox", icon: Inbox },
  { href: "tickets", label: "Tickets", icon: Ticket },
  { href: "customers", label: "Customers", icon: UsersRound },
  { section: "Store" },
  { href: "orders", label: "Orders", icon: ShoppingBag },
  { href: "returns", label: "Returns", icon: RotateCcw },
  { href: "products", label: "Products", icon: Package },
  { section: "Assistant" },
  { href: "", label: "Overview", icon: BarChart3 },
  { href: "assistant", label: "AI settings", icon: Bot },
  { href: "knowledge", label: "Knowledge base", icon: BookOpen },
  { href: "widget", label: "Chat widget", icon: PanelsTopLeft },
  { section: "Account", admin: true },
  { href: "team", label: "Team", icon: Users, admin: true },
  { href: "integrations", label: "Integrations", icon: Plug, admin: true },
  { href: "billing", label: "Billing", icon: CreditCard, admin: true },
  { href: "settings", label: "Settings", icon: Settings, admin: true },
] as const;

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
}

/** The store dashboard's frame: loads the store in the browser, then the sidebar and the page. */
export function StoreShell({ children }: { children: React.ReactNode }) {
  const { storeId } = useParams<{ storeId: string }>();
  const pathname = usePathname();
  const router = useRouter();
  const { user } = useSession();
  const { data: store, error, reload, setData } = useApi<Store>(`/stores/${storeId}`);
  // The mobile menu is open on the page it was opened from; navigating closes it.
  const [menuAt, setMenuAt] = useState<string | null>(null);
  const menuOpen = menuAt === pathname;
  const setMenuOpen = (open: boolean) => setMenuAt(open ? pathname : null);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuAt(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  if (error)
    return (
      <div className="mx-auto max-w-md p-12">
        <ErrorNote error={error} />
        <Link className="mt-4 block text-sm font-medium text-brand-600" href="/stores">Back to your stores</Link>
      </div>
    );
  if (!store) return <Spinner />;

  const base = `/stores/${storeId}`;
  const active = (href: string) => (href === "" ? pathname === base : pathname.startsWith(`${base}/${href}`));
  const admin = canAdmin(store);
  const current = NAV.find((item) => "href" in item && active(item.href));

  async function signOut() {
    await api("/auth/sign-out", { method: "POST" });
    router.replace("/login");
  }

  const sidebar = (
    <>
      <div className="flex items-center justify-between px-4 pt-4 pb-3">
        <Logo />
        <button className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 md:hidden" onClick={() => setMenuOpen(false)} aria-label="Close menu">
          <X className="size-4" />
        </button>
      </div>
      <div className="px-3">
        <Link
          href="/stores"
          className="flex items-center gap-2.5 rounded-xl bg-white p-2 shadow-card ring-1 ring-slate-900/[0.07] transition-shadow hover:shadow-raised"
          title="Switch store"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-xs font-semibold text-white shadow-sm">
            {initials(store.name)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-slate-900">{store.name}</span>
            <span className="block truncate text-[11px] capitalize text-slate-500">{store.plan} plan · {store.role}</span>
          </span>
          <ChevronsUpDown className="size-4 shrink-0 text-slate-400" />
        </Link>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 py-3">
        {NAV.filter((item) => !("admin" in item && item.admin) || admin).map((item, i) =>
          "section" in item ? (
            <p key={i} className="px-2.5 pt-5 pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-400 first:pt-1">{item.section}</p>
          ) : (
            <Link
              key={item.href}
              href={item.href ? `${base}/${item.href}` : base}
              aria-current={active(item.href) ? "page" : undefined}
              className={cn(
                "group relative flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-sm transition-colors",
                active(item.href)
                  ? "bg-white font-medium text-slate-900 shadow-card ring-1 ring-slate-900/[0.07]"
                  : "text-slate-600 hover:bg-slate-900/[0.04] hover:text-slate-900",
              )}
            >
              {active(item.href) && <span className="absolute inset-y-2 -left-3 w-[3px] rounded-r-full bg-brand-600" aria-hidden />}
              <item.icon className={cn("size-4 shrink-0", active(item.href) ? "text-brand-600" : "text-slate-400 group-hover:text-slate-600")} />
              {item.label}
            </Link>
          ),
        )}
      </nav>
      <div className="m-3 flex items-center gap-2.5 rounded-xl p-2 ring-1 ring-slate-900/[0.06]">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-slate-200 text-xs font-semibold text-slate-600">{initials(user.name)}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-slate-900">{user.name}</span>
          <span className="block truncate text-[11px] text-slate-500">{user.email}</span>
        </span>
        <button className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700" title="Sign out" aria-label="Sign out" onClick={signOut}>
          <LogOut className="size-4" />
        </button>
      </div>
    </>
  );

  return (
    <StoreProvider value={{ store, reload, setStore: setData }}>
      <div className="app-canvas flex min-h-screen">
        <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-slate-900/[0.06] bg-slate-50/80 backdrop-blur md:flex">{sidebar}</aside>

        {menuOpen && (
          <div className="fixed inset-0 z-40 md:hidden">
            <div className="absolute inset-0 animate-fade-in bg-slate-950/40 backdrop-blur-[2px]" onClick={() => setMenuOpen(false)} />
            <aside className="relative flex h-full w-72 max-w-[85vw] animate-slide-in flex-col bg-slate-50 shadow-2xl">{sidebar}</aside>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-900/[0.06] bg-white/80 px-4 py-2.5 backdrop-blur md:hidden">
            <button className="-ml-1 rounded-lg p-1.5 text-slate-600 hover:bg-slate-100" onClick={() => setMenuOpen(true)} aria-label="Open menu">
              <Menu className="size-5" />
            </button>
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-900">{current && "label" in current ? current.label : store.name}</span>
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-[10px] font-semibold text-white">{initials(store.name)}</span>
          </header>
          <main className="min-w-0 flex-1">{children}</main>
        </div>
      </div>
    </StoreProvider>
  );
}
