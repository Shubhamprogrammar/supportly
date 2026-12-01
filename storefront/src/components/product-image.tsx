import { Footprints, Mountain, Package, ShoppingBag, Sparkles, Zap } from "lucide-react";

const STYLES: Array<{ match: RegExp; gradient: string; Icon: typeof Package }> = [
  { match: /run|sport|train/i, gradient: "from-orange-100 via-rose-100 to-amber-50", Icon: Zap },
  { match: /hik|boot|trail|outdoor/i, gradient: "from-emerald-100 via-teal-50 to-lime-50", Icon: Mountain },
  { match: /walk|casual|sneak|lifestyle/i, gradient: "from-sky-100 via-indigo-50 to-cyan-50", Icon: Footprints },
  { match: /sock|access|care|bag/i, gradient: "from-violet-100 via-fuchsia-50 to-pink-50", Icon: ShoppingBag },
  { match: /kid|sandal|slide/i, gradient: "from-yellow-100 via-orange-50 to-rose-50", Icon: Sparkles },
];

/** The product photo, or (demo data has none) a gradient and icon chosen by category. */
export function ProductImage({ title, category, imageUrl, className = "" }: { title: string; category: string | null; imageUrl: string | null; className?: string }) {
  if (imageUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- any store's image host, no next/image config
    return <img src={imageUrl} alt={title} className={`aspect-square w-full rounded-2xl object-cover ${className}`} loading="lazy" />;
  }
  const style = STYLES.find((s) => s.match.test(`${category ?? ""} ${title}`)) ?? {
    gradient: "from-slate-100 via-stone-50 to-zinc-100",
    Icon: Package,
  };
  return (
    <div className={`relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-br ${style.gradient} ${className}`} role="img" aria-label={title}>
      <style.Icon className="size-1/4 text-slate-900/15" strokeWidth={1.25} />
      <span className="absolute bottom-3 left-4 right-4 truncate text-xs font-medium uppercase tracking-widest text-slate-900/30">{category ?? "Demo Shoes"}</span>
    </div>
  );
}
