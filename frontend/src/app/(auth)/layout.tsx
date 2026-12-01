import { BookOpen, Headset, PackageSearch } from "lucide-react";
import Link from "next/link";
import { Logo } from "@/components/brand";

const POINTS = [
  { icon: PackageSearch, text: "Tracks orders and starts returns on its own" },
  { icon: BookOpen, text: "Answers only from your own policies" },
  { icon: Headset, text: "Hands tricky chats to your team with a summary" },
];

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative flex flex-col items-center justify-center px-4 py-12">
        <div className="hero-glow pointer-events-none absolute inset-0 lg:hidden" aria-hidden />
        <Link href="/" className="relative mb-8 lg:absolute lg:top-6 lg:left-8 lg:mb-0">
          <Logo size="lg" />
        </Link>
        <div className="relative w-full max-w-sm animate-pop-in rounded-2xl bg-white p-7 shadow-raised ring-1 ring-slate-900/[0.07] lg:shadow-none lg:ring-0">{children}</div>
      </div>

      <aside className="relative hidden overflow-hidden bg-gradient-to-br from-brand-800 via-brand-700 to-violet-600 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="dot-grid pointer-events-none absolute inset-0 opacity-25 invert" aria-hidden />
        <div className="pointer-events-none absolute -right-32 -bottom-32 size-[28rem] rounded-full bg-sky-400/20 blur-3xl" aria-hidden />
        <div />
        <div className="relative max-w-md">
          <h2 className="text-3xl font-semibold tracking-tight text-balance">Your store&apos;s support, answered in seconds.</h2>
          <ul className="mt-8 space-y-4">
            {POINTS.map((p) => (
              <li key={p.text} className="flex items-center gap-3 text-brand-50">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-white/10 ring-1 ring-inset ring-white/15 backdrop-blur">
                  <p.icon className="size-4" />
                </span>
                {p.text}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-sm text-brand-200">English, Hindi and Hinglish · chat and voice</p>
      </aside>
    </div>
  );
}
