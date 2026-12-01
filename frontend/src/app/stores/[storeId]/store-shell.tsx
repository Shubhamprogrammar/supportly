"use client";

import {
  BarChart3,
  BookOpen,
  Bot,
  ChevronsUpDown,
  CreditCard,
  Inbox,
  LogOut,
  MessagesSquare,
  Package,
  PanelsTopLeft,
  Plug,
  RotateCcw,
  Settings,
  ShoppingBag,
  Ticket,
  Users,
  UsersRound,
} from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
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

/** The store dashboard's frame: loads the store in the browser, then the sidebar and the page. */
export function StoreShell({ children }: { children: React.ReactNode }) {
  const { storeId } = useParams<{ storeId: string }>();
  const pathname = usePathname();
  const router = useRouter();
  const { user } = useSession();
  const { data: store, error, reload, setData } = useApi<Store>(`/stores/${storeId}`);

  if (error) return <div className="mx-auto max-w-md p-12"><ErrorNote error={error} /><Link className="mt-4 block text-sm text-indigo-600" href="/stores">Back to your stores</Link></div>;
  if (!store) return <Spinner />;

  const base = `/stores/${storeId}`;
  const active = (href: string) => (href === "" ? pathname === base : pathname.startsWith(`${base}/${href}`));
  const admin = canAdmin(store);

  return (
    <StoreProvider value={{ store, reload, setStore: setData }}>
      <div className="flex min-h-screen">
        <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-slate-200 bg-white md:flex">
          <Link href="/stores" className="flex items-center gap-2 border-b border-slate-100 px-4 py-3.5 hover:bg-slate-50" title="Switch store">
            <MessagesSquare className="size-5 shrink-0 text-indigo-600" />
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{store.name}</span>
            <ChevronsUpDown className="size-4 text-slate-400" />
          </Link>
          <nav className="flex-1 overflow-y-auto px-2 py-3">
            {NAV.filter((item) => !("admin" in item && item.admin) || admin).map((item, i) =>
              "section" in item ? (
                <p key={i} className="px-2 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-slate-400 first:pt-0">{item.section}</p>
              ) : (
                <Link
                  key={item.href}
                  href={item.href ? `${base}/${item.href}` : base}
                  className={cn(
                    "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm",
                    active(item.href) ? "bg-indigo-50 font-medium text-indigo-700" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900",
                  )}
                >
                  <item.icon className="size-4" /> {item.label}
                </Link>
              ),
            )}
          </nav>
          <div className="flex items-center gap-2 border-t border-slate-100 px-4 py-3 text-sm">
            <span className="min-w-0 flex-1 truncate text-slate-600" title={user.email}>{user.name}</span>
            <button
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              title="Sign out"
              onClick={async () => {
                await api("/auth/sign-out", { method: "POST" });
                router.replace("/login");
              }}
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </aside>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </StoreProvider>
  );
}
