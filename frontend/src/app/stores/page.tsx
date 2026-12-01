"use client";

import { ArrowRight, LogOut, Plus, Store as StoreIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { Logo } from "@/components/brand";
import { useSession } from "@/components/session";
import { Badge, Button, Card, ErrorNote, Field, Input, Modal, Spinner, Toggle } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import type { Store } from "@/lib/types";

export default function StoresPage() {
  const { user } = useSession();
  const router = useRouter();
  const { data: stores } = useApi<Store[]>("/stores");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", websiteUrl: "", supportEmail: "", withDemoData: true });
  const { busy, error, run } = useAction();

  async function create(e: FormEvent) {
    e.preventDefault();
    const store = await run(() =>
      api<Store>("/stores", {
        body: {
          name: form.name,
          websiteUrl: form.websiteUrl || undefined,
          supportEmail: form.supportEmail || undefined,
          withDemoData: form.withDemoData,
        },
      }),
    );
    if (store) router.push(`/stores/${store.id}`);
  }

  return (
    <div className="app-canvas min-h-screen">
      <header className="border-b border-slate-900/[0.06] bg-white/70 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3.5 sm:px-6">
          <Logo />
          <div className="flex items-center gap-2 text-sm text-slate-600">
            <span className="hidden sm:inline">{user.name}</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                await api("/auth/sign-out", { method: "POST" });
                router.replace("/login");
              }}
            >
              <LogOut className="size-3.5" /> Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">Welcome back, {user.name.split(" ")[0]}</h1>
            <p className="mt-1 text-sm text-slate-500">Pick a store to open its support dashboard.</p>
          </div>
        </div>

        {!stores ? (
          <Spinner />
        ) : stores.length === 0 ? (
          <Card>
            <div className="py-12 text-center">
              <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-gradient-to-b from-brand-50 to-white text-brand-500 ring-1 ring-brand-100">
                <StoreIcon className="size-6" />
              </span>
              <p className="mt-4 text-base font-semibold text-slate-900">Create your first store</p>
              <p className="mx-auto mt-1 max-w-sm text-sm text-slate-500">Start with sample products and orders, so you can try the AI assistant straight away.</p>
              <Button className="mt-6" onClick={() => setOpen(true)}><Plus className="size-4" /> Create a store</Button>
            </div>
          </Card>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {stores.map((s) => (
              <li key={s.id}>
                <Link
                  href={`/stores/${s.id}`}
                  className="group flex h-full flex-col rounded-2xl bg-white p-5 shadow-card ring-1 ring-slate-900/[0.07] transition-all hover:-translate-y-0.5 hover:shadow-raised hover:ring-brand-200"
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-sm font-semibold text-white shadow-sm">
                      {s.name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("")}
                    </span>
                    <ArrowRight className="size-4 text-slate-300 transition-all group-hover:translate-x-0.5 group-hover:text-brand-600" />
                  </div>
                  <p className="mt-4 truncate font-semibold tracking-tight text-slate-900">{s.name}</p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <Badge color="indigo">{s.plan} plan</Badge>
                    <Badge>{s.role}</Badge>
                    {s.isDemo && <Badge color="purple">Sample data</Badge>}
                  </div>
                </Link>
              </li>
            ))}
            <li>
              <button
                onClick={() => setOpen(true)}
                className="flex h-full min-h-36 w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-200 text-sm font-medium text-slate-500 transition-colors hover:border-brand-300 hover:bg-brand-50/40 hover:text-brand-700"
              >
                <Plus className="size-5" /> New store
              </button>
            </li>
          </ul>
        )}
      </main>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Create a store"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button form="create-store" type="submit" busy={busy}>Create store</Button>
          </>
        }
      >
        <form id="create-store" onSubmit={create} className="space-y-4">
          <Field label="Store name">
            <Input required maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Acme Shoes" />
          </Field>
          <Field label="Website" hint="Optional.">
            <Input type="url" value={form.websiteUrl} onChange={(e) => setForm({ ...form, websiteUrl: e.target.value })} placeholder="https://acme.example" />
          </Field>
          <Field label="Support email" hint="Shown to shoppers when live chat isn't available.">
            <Input type="email" value={form.supportEmail} onChange={(e) => setForm({ ...form, supportEmail: e.target.value })} />
          </Field>
          <Toggle
            checked={form.withDemoData}
            onChange={(v) => setForm({ ...form, withDemoData: v })}
            label="Add sample data"
            hint="24 products, 40 orders and store policies, so you can try everything straight away."
          />
          <ErrorNote error={error} />
        </form>
      </Modal>
    </div>
  );
}
