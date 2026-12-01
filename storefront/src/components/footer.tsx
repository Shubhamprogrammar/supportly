import Link from "next/link";

export function Footer({ storeName, supportEmail }: { storeName: string; supportEmail: string | null }) {
  return (
    <footer className="mt-24 border-t border-slate-200 bg-white">
      <div className="mx-auto grid max-w-6xl gap-8 px-5 py-12 text-sm text-slate-600 sm:grid-cols-3">
        <div>
          <p className="font-semibold text-slate-900">{storeName}</p>
          <p className="mt-2">Shoes for every road. A demo store showing Supportly&apos;s AI support.</p>
        </div>
        <div className="space-y-2">
          <p className="font-semibold text-slate-900">Shop</p>
          <Link href="/products" className="block hover:text-slate-900">All products</Link>
          <Link href="/account" className="block hover:text-slate-900">Your orders</Link>
        </div>
        <div className="space-y-2">
          <p className="font-semibold text-slate-900">Help</p>
          <Link href="/help" className="block hover:text-slate-900">Shipping and returns</Link>
          <p>Chat with us: bottom right of every page</p>
          {supportEmail && <a href={`mailto:${supportEmail}`} className="block hover:text-slate-900">{supportEmail}</a>}
        </div>
      </div>
    </footer>
  );
}
