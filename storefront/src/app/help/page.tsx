import { MessageCircle, Package, RotateCcw, Truck } from "lucide-react";
import type { Metadata } from "next";
import { getStore } from "@/lib/store";

export const metadata: Metadata = { title: "Help" };

export default async function Help() {
  const store = await getStore();
  const sections = [
    { Icon: Truck, title: "Shipping", text: "Orders ship in 1–2 working days. Delivery takes 3–7 days depending on your pincode. Shipping is free over ₹999." },
    { Icon: RotateCcw, title: "Returns", text: `Return unused items with their tags and box within ${store.returnWindowDays} days of delivery. Start a return from the chat: it checks your order and books the pickup.` },
    { Icon: Package, title: "Order status", text: "Signed in? Your orders and tracking are under Account. The chat can also tell you where an order is." },
  ];
  return (
    <div className="mx-auto max-w-3xl px-5 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">Help</h1>
      <div className="mt-8 rounded-2xl bg-slate-900 p-6 text-white">
        <p className="flex items-center gap-2 font-semibold"><MessageCircle className="size-5" /> The fastest way: chat with us</p>
        <p className="mt-2 text-sm text-slate-300">
          Click <span className="font-medium text-white">Chat with us</span> at the bottom right. Our assistant answers in seconds, in English, Hindi or Hinglish, by text or voice. It can track an order, start a return, or pass you to our team.
        </p>
      </div>
      <div className="mt-6 space-y-4">
        {sections.map(({ Icon, title, text }) => (
          <section key={title} className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
            <h2 className="flex items-center gap-2 font-semibold"><Icon className="size-5" /> {title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">{text}</p>
          </section>
        ))}
      </div>
      {store.supportEmail && (
        <p className="mt-6 text-sm text-slate-600">Prefer email? <a className="font-medium underline" href={`mailto:${store.supportEmail}`}>{store.supportEmail}</a></p>
      )}
    </div>
  );
}
