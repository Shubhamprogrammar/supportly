import type { Metadata } from "next";
import Link from "next/link";
import { ProductGrid } from "@/components/product-card";
import { storeApi } from "@/lib/store-api";

export const metadata: Metadata = { title: "Shop" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.slice(0, 100) ?? "";

export default async function Products({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const q = one(params.q).trim();
  const category = one(params.category).trim();
  const [categories, products] = await Promise.all([storeApi.categories(), storeApi.products({ q, category, limit: 100 })]);
  const link = (c: string) => {
    const search = new URLSearchParams();
    if (c) search.set("category", c);
    if (q) search.set("q", q);
    const text = search.toString();
    return text ? `/products?${text}` : "/products";
  };

  return (
    <div className="mx-auto max-w-6xl px-5 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{q ? `Results for “${q}”` : category || "All products"}</h1>
      <p className="mt-1 text-sm text-slate-500">{products.length} {products.length === 1 ? "product" : "products"}</p>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {[{ name: "", label: "All" }, ...categories.map((c) => ({ name: c.name, label: c.name }))].map((c) => (
          <Link
            key={c.label}
            href={link(c.name)}
            className={`rounded-full px-4 py-1.5 text-sm ring-1 ring-inset ${c.name === category ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-700 ring-slate-200 hover:ring-slate-400"}`}
          >
            {c.label}
          </Link>
        ))}
        <form action="/products" className="ml-auto flex items-center gap-2">
          {category && <input type="hidden" name="category" value={category} />}
          <input name="q" defaultValue={q} placeholder="Search" aria-label="Search products" className="w-44 rounded-full border border-slate-200 bg-white px-4 py-1.5 text-sm outline-none focus:border-slate-400" />
        </form>
      </div>

      <div className="mt-8">
        <ProductGrid products={products} />
      </div>
    </div>
  );
}
