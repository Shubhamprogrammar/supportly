import Link from "next/link";
import { money } from "@/lib/format";
import type { Product } from "@/lib/store-api";
import { ProductImage } from "./product-image";

export function ProductCard({ product }: { product: Product }) {
  return (
    <Link href={`/products/${encodeURIComponent(product.sku)}`} className="group block">
      <div className="relative">
        <ProductImage title={product.title} category={product.category} imageUrl={product.imageUrl} className="transition duration-300 group-hover:scale-[1.02]" />
        {!product.inStock && <span className="absolute left-3 top-3 rounded-full bg-white/90 px-2.5 py-1 text-xs font-medium text-slate-700 shadow-sm">Out of stock</span>}
      </div>
      <div className="mt-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-slate-900 group-hover:underline">{product.title}</p>
          <p className="text-xs text-slate-500">{product.category ?? "Shoes"}</p>
        </div>
        <p className="shrink-0 text-sm font-semibold">{money(product.price, product.currency)}</p>
      </div>
    </Link>
  );
}

export function ProductGrid({ products }: { products: Product[] }) {
  if (!products.length) return <p className="rounded-2xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-500">No products found.</p>;
  return (
    <div className="grid grid-cols-2 gap-x-5 gap-y-9 md:grid-cols-3 lg:grid-cols-4">
      {products.map((p) => (
        <ProductCard key={p.sku} product={p} />
      ))}
    </div>
  );
}
