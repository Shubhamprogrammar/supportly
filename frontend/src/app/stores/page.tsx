"use client";

import { MessagesSquare, Plus, Store as StoreIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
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
    <div className="mx-auto max-w-3xl px-4 py-12">
      <div className="mb-8 flex items-center justify-between">
        <div className="flex items-center gap-2 text-lg font-semibold">
          <MessagesSquare className="size-6 text-indigo-600" /> Supportly
        </div>
        <div className="flex items-center gap-3 text-sm text-slate-500">
          {user.name}
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              await api("/auth/sign-out", { method: "POST" });
              router.replace("/login");
            }}
          >
            Sign out
          </Button>
        </div>
      </div>
      <Card
        title="Your stores"
        description="Pick a store to open its support dashboard."
        actions={
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus className="size-4" /> New store
          </Button>
        }
      >
        {!stores ? (
          <Spinner />
        ) : stores.length === 0 ? (
          <div className="py-10 text-center">
            <StoreIcon className="mx-auto size-10 text-slate-300" />
            <p className="mt-3 text-sm font-medium">No stores yet</p>
            <p className="mt-1 text-sm text-slate-500">Create one to try the AI assistant with sample products and orders.</p>
            <Button className="mt-4" onClick={() => setOpen(true)}>Create a store</Button>
          </div>
        ) : (
          <ul className="-my-2 divide-y divide-slate-100">
            {stores.map((s) => (
              <li key={s.id}>
                <Link href={`/stores/${s.id}`} className="flex items-center justify-between py-3 hover:text-indigo-600">
                  <span className="font-medium">{s.name}</span>
                  <span className="flex gap-2">
                    {s.isDemo && <Badge color="purple">Demo data</Badge>}
                    <Badge>{s.role}</Badge>
                    <Badge color="indigo">{s.plan}</Badge>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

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
