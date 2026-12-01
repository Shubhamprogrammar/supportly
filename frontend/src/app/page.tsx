import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Check,
  Headset,
  Languages,
  Mic,
  PackageSearch,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Truck,
} from "lucide-react";
import Link from "next/link";
import { Logo, LogoMark } from "@/components/brand";

const FEATURES = [
  { icon: PackageSearch, title: "Order tracking", text: "Shoppers verify once, then ask “where’s my order?” and get the real status, carrier and tracking link." },
  { icon: RotateCcw, title: "Returns and cancellations", text: "Checks your return window and rules, then starts the return after the shopper confirms." },
  { icon: BookOpen, title: "Answers from your policies", text: "Upload your shipping, returns and FAQ pages. Every answer comes from them, with the source shown." },
  { icon: Headset, title: "Clean handover", text: "When it can’t help, it hands the chat to your team with a summary, so nobody repeats themselves." },
  { icon: Languages, title: "English, Hindi and Hinglish", text: "Replies the way your shoppers write, including Roman-script Hinglish." },
  { icon: Mic, title: "Voice", text: "Hold to talk in the widget; the assistant answers out loud." },
  { icon: ShieldCheck, title: "Private by design", text: "Order details only for verified shoppers. Refunds and exceptions stay with your team." },
  { icon: BarChart3, title: "Analytics", text: "See how many chats the AI solves, response times, ratings and your busiest hours." },
];

const STEPS = [
  ["Connect your store", "Import products and orders by CSV or connect Shopify."],
  ["Add your policies", "Upload PDFs, paste text or add links to your help pages."],
  ["Paste one script tag", "The chat bubble appears on your site. Your team works from the inbox."],
];

/** A static picture of the widget answering an order question, for the hero. */
function ChatPreview() {
  return (
    <div className="relative mx-auto w-full max-w-[380px]">
      <div className="absolute -inset-6 -z-10 rounded-[2rem] bg-gradient-to-br from-brand-400/30 via-sky-300/20 to-transparent blur-2xl" aria-hidden />
      <div className="overflow-hidden rounded-2xl bg-white shadow-2xl shadow-brand-900/15 ring-1 ring-slate-900/10">
        <div className="flex items-center gap-3 bg-gradient-to-r from-brand-600 to-brand-700 px-4 py-3.5 text-white">
          <LogoMark className="size-8 bg-white/15 from-transparent to-transparent shadow-none" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Kavya Fashion support</p>
            <p className="flex items-center gap-1.5 text-[11px] text-white/75">
              <span className="size-1.5 rounded-full bg-emerald-400" /> Replies instantly
            </p>
          </div>
        </div>
        <div className="space-y-3 bg-slate-50 px-4 py-4 text-[13px] leading-relaxed">
          <p className="ml-auto w-fit max-w-[80%] rounded-2xl rounded-br-md bg-brand-600 px-3.5 py-2 text-white">Mera order kab aayega? #KF-1042</p>
          <div className="max-w-[88%] space-y-2">
            <p className="rounded-2xl rounded-bl-md bg-white px-3.5 py-2 text-slate-700 shadow-sm ring-1 ring-slate-900/5">
              Aapka order ship ho gaya hai! It&apos;s with Delhivery and should arrive by <b>Thursday</b>.
            </p>
            <div className="rounded-xl bg-white p-3 shadow-sm ring-1 ring-slate-900/5">
              <div className="flex items-center gap-2.5">
                <span className="flex size-8 items-center justify-center rounded-lg bg-violet-50 text-violet-600"><Truck className="size-4" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-slate-900">Order #KF-1042 · Shipped</p>
                  <p className="text-[11px] text-slate-500">Cotton kurta set · ₹1,899</p>
                </div>
              </div>
              <div className="mt-3 flex gap-1">
                {[1, 1, 1, 0].map((on, i) => (
                  <span key={i} className={`h-1 flex-1 rounded-full ${on ? "bg-brand-500" : "bg-slate-200"}`} />
                ))}
              </div>
            </div>
          </div>
          <p className="ml-auto w-fit max-w-[80%] rounded-2xl rounded-br-md bg-brand-600 px-3.5 py-2 text-white">Can I return it if it doesn&apos;t fit?</p>
          <p className="flex w-fit items-center gap-1 rounded-2xl rounded-bl-md bg-white px-3.5 py-2.5 shadow-sm ring-1 ring-slate-900/5">
            {[0, 150, 300].map((d) => (
              <span key={d} className="size-1.5 animate-bounce rounded-full bg-slate-400" style={{ animationDelay: `${d}ms` }} />
            ))}
          </p>
        </div>
        <div className="flex items-center gap-2 border-t border-slate-100 px-3 py-2.5">
          <span className="flex-1 rounded-full bg-slate-100 px-3.5 py-2 text-xs text-slate-400">Type a message…</span>
          <span className="flex size-8 items-center justify-center rounded-full bg-brand-600 text-white"><Mic className="size-3.5" /></span>
        </div>
      </div>

      <div className="absolute top-20 -left-28 hidden animate-pop-in rounded-xl bg-white px-3 py-2.5 shadow-raised ring-1 ring-slate-900/5 xl:block">
        <p className="text-[10px] font-medium uppercase tracking-wider text-slate-400">Solved by AI</p>
        <p className="text-xl font-semibold tracking-tight text-slate-900">82%</p>
      </div>
      <div className="absolute bottom-28 -left-24 hidden items-center gap-2 rounded-xl bg-white px-3 py-2.5 shadow-raised ring-1 ring-slate-900/5 xl:flex">
        <span className="flex size-7 items-center justify-center rounded-full bg-emerald-50 text-emerald-600"><BookOpen className="size-3.5" /></span>
        <p className="text-xs text-slate-600">Source: <span className="font-medium text-slate-900">Returns policy</span></p>
      </div>
    </div>
  );
}

export default function Home() {
  return (
    <div className="overflow-x-clip bg-white">
      <div className="relative">
        <div className="hero-glow pointer-events-none absolute inset-0" aria-hidden />
        <div className="dot-grid pointer-events-none absolute inset-0" aria-hidden />

        <header className="relative mx-auto flex max-w-6xl items-center justify-between px-4 py-5 sm:px-6">
          <Logo size="lg" />
          <nav className="flex items-center gap-1.5 text-sm sm:gap-2">
            <Link href="/login" className="rounded-lg px-3 py-2 font-medium text-slate-700 transition-colors hover:bg-slate-900/5">Sign in</Link>
            <Link href="/register" className="rounded-lg bg-slate-900 px-3.5 py-2 font-medium text-white shadow-sm transition-colors hover:bg-slate-800">Start free</Link>
          </nav>
        </header>

        <section className="relative mx-auto grid max-w-6xl items-center gap-14 px-4 pt-10 pb-20 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:pt-16 lg:pb-28">
          <div className="text-center lg:text-left">
            <p className="inline-flex items-center gap-1.5 rounded-full bg-white/70 px-3 py-1 text-xs font-medium text-brand-700 shadow-sm ring-1 ring-brand-200 backdrop-blur">
              <Sparkles className="size-3.5" /> AI customer support for online stores
            </p>
            <h1 className="mt-6 text-4xl font-semibold tracking-tight text-balance text-slate-900 sm:text-5xl lg:text-[3.5rem] lg:leading-[1.05]">
              Answer every shopper in seconds,{" "}
              <span className="bg-gradient-to-r from-brand-600 via-violet-500 to-sky-500 bg-clip-text text-transparent">without growing your support team</span>
            </h1>
            <p className="mx-auto mt-6 max-w-xl text-lg text-pretty text-slate-600 lg:mx-0">
              A chat and voice assistant that knows your orders, products and policies. It tracks deliveries, starts returns,
              and hands over to your team, in your shoppers&apos; language.
            </p>
            <div className="mt-9 flex flex-col items-center gap-3 sm:flex-row sm:justify-center lg:justify-start">
              <Link
                href="/register"
                className="group inline-flex items-center gap-2 rounded-xl bg-brand-600 px-5 py-3 text-sm font-semibold text-white shadow-brand ring-1 ring-inset ring-white/15 transition-all hover:bg-brand-700 hover:shadow-lg"
              >
                Create a store with sample data <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
              </Link>
              <Link href="/login" className="rounded-xl px-5 py-3 text-sm font-semibold text-slate-700 ring-1 ring-slate-900/10 transition-colors hover:bg-slate-50">
                Sign in to your dashboard
              </Link>
            </div>
            <ul className="mt-6 flex flex-wrap justify-center gap-x-5 gap-y-2 text-xs text-slate-500 lg:justify-start">
              {["Free plan", "100 AI conversations a month", "No card needed"].map((t) => (
                <li key={t} className="flex items-center gap-1.5"><Check className="size-3.5 text-emerald-500" /> {t}</li>
              ))}
            </ul>
          </div>
          <ChatPreview />
        </section>
      </div>

      <section className="relative border-t border-slate-900/[0.06] bg-slate-50 py-20 sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold text-brand-600">Everything a support agent does</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight text-balance text-slate-900 sm:text-4xl">Handles the busywork, knows when to hand over</h2>
          </div>
          <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map((f) => (
              <div key={f.title} className="group rounded-2xl bg-white p-6 shadow-card ring-1 ring-slate-900/[0.07] transition-all hover:-translate-y-0.5 hover:shadow-raised">
                <span className="flex size-10 items-center justify-center rounded-xl bg-gradient-to-b from-brand-50 to-brand-100/60 text-brand-600 ring-1 ring-inset ring-brand-200/60 transition-colors group-hover:from-brand-600 group-hover:to-brand-700 group-hover:text-white">
                  <f.icon className="size-5" />
                </span>
                <h3 className="mt-4 text-[15px] font-semibold tracking-tight text-slate-900">{f.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{f.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-4 py-20 sm:px-6 sm:py-24">
        <div className="text-center">
          <p className="text-sm font-semibold text-brand-600">Set up in an afternoon</p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">Live in three steps</h2>
        </div>
        <ol className="relative mt-14 grid gap-10 sm:grid-cols-3 sm:gap-6">
          <div className="absolute top-5 right-[16%] left-[16%] hidden h-px bg-gradient-to-r from-brand-200 via-brand-300 to-brand-200 sm:block" aria-hidden />
          {STEPS.map(([title, text], i) => (
            <li key={title} className="relative text-center">
              <span className="relative mx-auto flex size-10 items-center justify-center rounded-full bg-white text-sm font-semibold text-brand-700 shadow-card ring-1 ring-brand-200">
                {i + 1}
              </span>
              <h3 className="mt-4 text-[15px] font-semibold text-slate-900">{title}</h3>
              <p className="mx-auto mt-1.5 max-w-60 text-sm text-slate-600">{text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="px-4 pb-20 sm:px-6">
        <div className="relative mx-auto max-w-5xl overflow-hidden rounded-3xl bg-gradient-to-br from-brand-700 via-brand-600 to-violet-500 px-6 py-14 text-center shadow-2xl shadow-brand-700/25 sm:px-12">
          <div className="dot-grid pointer-events-none absolute inset-0 opacity-30 invert" aria-hidden />
          <h2 className="relative text-3xl font-semibold tracking-tight text-balance text-white sm:text-4xl">Give every shopper an answer tonight</h2>
          <p className="relative mx-auto mt-3 max-w-lg text-brand-100">Start with sample products and orders, try the assistant yourself, then add it to your store.</p>
          <Link
            href="/register"
            className="relative mt-8 inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-brand-700 shadow-lg transition-all hover:bg-brand-50"
          >
            Start free <ArrowRight className="size-4" />
          </Link>
        </div>
      </section>

      <footer className="border-t border-slate-900/[0.06]">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-4 py-8 text-xs text-slate-500 sm:flex-row sm:px-6">
          <Logo />
          <p>AI customer support for online stores.</p>
        </div>
      </footer>
    </div>
  );
}
