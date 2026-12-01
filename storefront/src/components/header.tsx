import { Footprints, Search, UserRound } from "lucide-react";
import Link from "next/link";
import type { Shopper } from "@/lib/session";
import { CartCount } from "./cart-count";

export function Header({ storeName, shopper }: { storeName: string; shopper: Shopper | null }) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center gap-6 px-5 py-3.5">
        <Link href="/" className="flex items-center gap-2 text-lg font-bold tracking-tight">
          <Footprints className="size-6" /> {storeName}
        </Link>
        <nav className="hidden items-center gap-5 text-sm text-slate-600 md:flex">
          <Link href="/products" className="hover:text-slate-900">Shop</Link>
          <Link href="/help" className="hover:text-slate-900">Help</Link>
        </nav>
        <form action="/products" className="ml-auto hidden max-w-xs flex-1 items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3.5 py-1.5 sm:flex">
          <Search className="size-4 text-slate-400" />
          <input name="q" placeholder="Search shoes" aria-label="Search products" className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400" />
        </form>
        <div className="ml-auto flex items-center gap-1 sm:ml-0">
          <Link href="/account" className="flex items-center gap-2 rounded-full p-2 text-sm text-slate-700 hover:bg-slate-100" aria-label="Your account">
            <UserRound className="size-5" />
            <span className="hidden max-w-32 truncate lg:inline">{shopper ? shopper.name.split(" ")[0] || "Account" : "Sign in"}</span>
          </Link>
          <CartCount />
        </div>
      </div>
    </header>
  );
}
