import { ArrowRight, MessageCircle, RotateCcw, Truck } from "lucide-react";
import Link from "next/link";
import { ProductGrid } from "@/components/product-card";
import { ProductImage } from "@/components/product-image";
import { getStore } from "@/lib/store";
import { storeApi } from "@/lib/store-api";

export default async function Home() {
  const [store, categories, products] = await Promise.all([getStore(), storeApi.categories(), storeApi.products({ limit: 8 })]);
  return (
    <>
      <section className="bg-slate-900 text-white">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-16 md:grid-cols-2 md:py-24">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-orange-300">Winter sale · up to 30% off</p>
            <h1 className="mt-4 text-4xl font-bold leading-tight tracking-tight md:text-5xl">Run further this season.</h1>
            <p className="mt-4 max-w-md text-slate-300">Trail, road and everyday shoes, delivered across India. Free shipping over ₹999 and {store.returnWindowDays}-day returns.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/products" className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-semibold text-slate-900 hover:bg-orange-50">
                Shop all <ArrowRight className="size-4" />
              </Link>
              <Link href="/help" className="inline-flex items-center gap-2 rounded-full border border-white/25 px-6 py-3 text-sm font-semibold hover:bg-white/10">
                Shipping and returns
              </Link>
            </div>
          </div>
          <div className="hidden grid-cols-2 gap-4 md:grid">
            {products.slice(0, 4).map((p, i) => (
              <ProductImage key={p.sku} title={p.title} category={p.category} imageUrl={p.imageUrl} className={i % 2 ? "translate-y-6" : ""} />
            ))}
          </div>
        </div>
      </section>

      <section className="border-b border-slate-200 bg-white">
        <div className="mx-auto grid max-w-6xl gap-6 px-5 py-6 text-sm text-slate-600 sm:grid-cols-3">
          <p className="flex items-center gap-3"><Truck className="size-5 text-slate-900" /> Free shipping over ₹999</p>
          <p className="flex items-center gap-3"><RotateCcw className="size-5 text-slate-900" /> {store.returnWindowDays}-day easy returns</p>
          <p className="flex items-center gap-3"><MessageCircle className="size-5 text-slate-900" /> Help in seconds: chat with us, bottom right</p>
        </div>
      </section>

      <div className="mx-auto max-w-6xl px-5">
        {categories.length > 0 && (
          <section className="pt-14">
            <h2 className="text-xl font-semibold tracking-tight">Shop by category</h2>
            <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
              {categories.map((c) => (
                <Link key={c.name} href={`/products?category=${encodeURIComponent(c.name)}`} className="group relative overflow-hidden rounded-2xl">
                  <ProductImage title={c.name} category={c.name} imageUrl={null} className="transition duration-300 group-hover:scale-105" />
                  <div className="absolute inset-x-3 bottom-3 rounded-xl bg-white/90 px-3 py-2 shadow-sm">
                    <p className="text-sm font-semibold">{c.name}</p>
                    <p className="text-xs text-slate-500">{c.count} products</p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}

        <section className="pt-16">
          <div className="flex items-end justify-between">
            <h2 className="text-xl font-semibold tracking-tight">Best sellers</h2>
            <Link href="/products" className="text-sm font-medium text-slate-600 hover:text-slate-900">View all</Link>
          </div>
          <div className="mt-6">
            <ProductGrid products={products} />
          </div>
        </section>
      </div>
    </>
  );
}
