import { Footprints, Search, ShoppingCart } from "lucide-react";
import type { Metadata } from "next";
import Script from "next/script";
import { Suspense } from "react";

export const metadata: Metadata = { title: "Demo shop" };

const PRODUCTS = [
  ["Trail Runner X", "₹2,499", "bg-orange-100"],
  ["Cloud Walk Sneakers", "₹1,899", "bg-sky-100"],
  ["Himalaya Hiking Boots", "₹4,299", "bg-emerald-100"],
  ["Marathon Pro 5", "₹5,499", "bg-rose-100"],
  ["Daily Walker 8", "₹2,799", "bg-amber-100"],
  ["Gym Trainer Flex", "₹2,199", "bg-violet-100"],
];

/** A pretend storefront with the real widget embedded, to see it the way shoppers will. */
async function Widget({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  return <Script src="/widget/loader.js" data-key={key} strategy="afterInteractive" />;
}

export default function DemoShop({ params }: { params: Promise<{ key: string }> }) {
  return (
    <div className="min-h-screen bg-white">
      <header className="border-b border-slate-200">
        <div className="mx-auto flex max-w-6xl items-center gap-6 px-6 py-4">
          <span className="flex items-center gap-2 text-lg font-bold"><Footprints className="size-6" /> Demo Shoes</span>
          <nav className="hidden gap-5 text-sm text-slate-600 md:flex"><span>Running</span><span>Walking</span><span>Boots</span><span>Accessories</span></nav>
          <div className="ml-auto flex items-center gap-4 text-slate-600"><Search className="size-5" /><ShoppingCart className="size-5" /></div>
        </div>
      </header>
      <section className="bg-slate-900 text-white">
        <div className="mx-auto max-w-6xl px-6 py-16">
          <p className="text-sm uppercase tracking-widest text-slate-400">Winter sale</p>
          <h1 className="mt-2 max-w-lg text-4xl font-bold">Run further this season</h1>
          <p className="mt-3 max-w-md text-slate-300">Free shipping over ₹999 · 30-day returns · Cash on delivery</p>
        </div>
      </section>
      <main className="mx-auto max-w-6xl px-6 py-12">
        <h2 className="mb-6 text-lg font-semibold">Best sellers</h2>
        <div className="grid grid-cols-2 gap-6 md:grid-cols-3">
          {PRODUCTS.map(([name, price, bg]) => (
            <div key={name}>
              <div className={`aspect-square rounded-xl ${bg}`} />
              <p className="mt-3 text-sm font-medium">{name}</p>
              <p className="text-sm text-slate-500">{price}</p>
            </div>
          ))}
        </div>
        <p className="mt-12 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
          This is a demo page. Open the chat in the corner and try: &ldquo;Where is my order 1042?&rdquo;, &ldquo;Can I return sale items?&rdquo;,
          &ldquo;Do you have trail shoes under 3000?&rdquo; or &ldquo;Mujhe kisi insaan se baat karni hai&rdquo;. To see order details, verify with an order
          number and its email from the store&apos;s Orders page.
        </p>
      </main>
      <Suspense>
        <Widget params={params} />
      </Suspense>
    </div>
  );
}
