import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Headset,
  Languages,
  MessagesSquare,
  Mic,
  PackageSearch,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";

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

export default function Home() {
  return (
    <div className="bg-white">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <span className="flex items-center gap-2 text-lg font-semibold">
          <MessagesSquare className="size-6 text-indigo-600" /> Supportly
        </span>
        <nav className="flex items-center gap-3 text-sm">
          <Link href="/login" className="rounded-md px-3 py-2 font-medium text-slate-700 hover:bg-slate-100">Sign in</Link>
          <Link href="/register" className="rounded-md bg-indigo-600 px-3.5 py-2 font-medium text-white hover:bg-indigo-700">Start free</Link>
        </nav>
      </header>

      <section className="mx-auto max-w-6xl px-6 pb-20 pt-14 text-center">
        <p className="mx-auto inline-flex rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">AI customer support for online stores</p>
        <h1 className="mx-auto mt-5 max-w-3xl text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
          Answer every shopper in seconds, without growing your support team
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-slate-600">
          A chat and voice assistant that knows your orders, products and policies. It tracks deliveries, starts returns,
          and hands over to your team, in your shoppers&apos; language.
        </p>
        <div className="mt-8 flex justify-center gap-3">
          <Link href="/register" className="inline-flex items-center gap-2 rounded-md bg-indigo-600 px-5 py-3 text-sm font-semibold text-white hover:bg-indigo-700">
            Create a store with sample data <ArrowRight className="size-4" />
          </Link>
        </div>
        <p className="mt-3 text-xs text-slate-500">Free plan · 100 AI conversations a month · no card needed</p>
      </section>

      <section className="border-t border-slate-100 bg-slate-50 py-20">
        <div className="mx-auto grid max-w-6xl gap-6 px-6 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
              <f.icon className="size-5 text-indigo-600" />
              <h3 className="mt-3 text-sm font-semibold text-slate-900">{f.title}</h3>
              <p className="mt-1.5 text-sm text-slate-600">{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-4xl px-6 py-20">
        <h2 className="text-center text-2xl font-bold text-slate-900">Live in three steps</h2>
        <ol className="mt-10 grid gap-6 sm:grid-cols-3">
          {[
            ["Connect your store", "Import products and orders by CSV or connect Shopify."],
            ["Add your policies", "Upload PDFs, paste text or add links to your help pages."],
            ["Paste one script tag", "The chat bubble appears on your site. Your team works from the inbox."],
          ].map(([title, text], i) => (
            <li key={title} className="text-center">
              <span className="mx-auto flex size-9 items-center justify-center rounded-full bg-indigo-600 text-sm font-semibold text-white">{i + 1}</span>
              <h3 className="mt-3 text-sm font-semibold">{title}</h3>
              <p className="mt-1 text-sm text-slate-600">{text}</p>
            </li>
          ))}
        </ol>
      </section>

      <footer className="border-t border-slate-100 py-8 text-center text-xs text-slate-500">Supportly</footer>
    </div>
  );
}
