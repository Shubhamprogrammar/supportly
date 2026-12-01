import { RotateCcw, ShieldCheck, Truck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AddToCart } from "@/components/add-to-cart";
import { ProductImage } from "@/components/product-image";
import { money } from "@/lib/format";
import { getStore } from "@/lib/store";
import { orNull, storeApi } from "@/lib/store-api";

type Params = { params: Promise<{ sku: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const product = await orNull(storeApi.product(decodeURIComponent((await params).sku)));
  return { title: product?.title ?? "Product not found" };
}

export default async function ProductPage({ params }: Params) {
  const sku = decodeURIComponent((await params).sku);
  const [store, product] = await Promise.all([getStore(), orNull(storeApi.product(sku))]);
  if (!product) notFound();

  return (
    <div className="mx-auto max-w-6xl px-5 py-10">
      <nav className="text-sm text-slate-500">
        <Link href="/products" className="hover:text-slate-900">Shop</Link>
        {product.category && (
          <>
            {" / "}
            <Link href={`/products?category=${encodeURIComponent(product.category)}`} className="hover:text-slate-900">{product.category}</Link>
          </>
        )}
      </nav>
      <div className="mt-6 grid gap-10 md:grid-cols-2">
        <ProductImage title={product.title} category={product.category} imageUrl={product.imageUrl} />
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{product.title}</h1>
          <p className="mt-2 text-2xl font-semibold">{money(product.price, product.currency)}</p>
          <p className="mt-1 text-sm text-slate-500">
            SKU {product.sku} · {product.inStock ? (product.stock <= 5 ? `Only ${product.stock} left` : "In stock") : "Out of stock"}
          </p>
          {product.description && <p className="mt-6 leading-relaxed text-slate-700">{product.description}</p>}
          <div className="mt-8">
            <AddToCart product={product} />
          </div>
          <ul className="mt-10 space-y-3 border-t border-slate-200 pt-6 text-sm text-slate-600">
            <li className="flex items-center gap-3"><Truck className="size-4" /> Free shipping over ₹999 · ships in 1–2 days</li>
            <li className="flex items-center gap-3"><RotateCcw className="size-4" /> {store.returnWindowDays}-day returns on unused items</li>
            <li className="flex items-center gap-3"><ShieldCheck className="size-4" /> Questions about sizing? Ask in the chat, bottom right.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
