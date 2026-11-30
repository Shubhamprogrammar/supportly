"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { canAdmin, useStore } from "@/components/session";
import { Saved } from "@/components/settings/common";
import { Button, Card, ErrorNote, Field, Input, Modal, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import type { Store } from "@/lib/types";

export default function SettingsPage() {
  const { store, setStore } = useStore();
  const router = useRouter();
  const admin = canAdmin(store);
  const [form, setForm] = useState({
    name: store.name,
    websiteUrl: store.websiteUrl ?? "",
    supportEmail: store.supportEmail ?? "",
    currency: store.currency,
    timezone: store.timezone,
    returnWindowDays: store.returnWindowDays,
  });
  const [saved, setSaved] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmName, setConfirmName] = useState("");
  const save = useAction();
  const del = useAction();
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => { setSaved(false); setForm((f) => ({ ...f, [k]: v })); };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const updated = await save.run(() =>
      api<Store>(`/stores/${store.id}`, {
        method: "PATCH",
        body: { ...form, websiteUrl: form.websiteUrl || null, supportEmail: form.supportEmail || null, returnWindowDays: Number(form.returnWindowDays) },
      }),
    );
    if (updated) { setStore(updated); setSaved(true); }
  }

  return (
    <div className="p-6 lg:p-8">
      <PageHeader title="Settings" description="Store details used by the assistant and in emails." />
      <div className="max-w-3xl space-y-6">
        <Card title="Store details">
          <form onSubmit={submit}>
            <fieldset disabled={!admin} className="grid gap-4 sm:grid-cols-2">
              <Field label="Store name" className="sm:col-span-2">
                <Input required maxLength={120} value={form.name} onChange={(e) => set("name", e.target.value)} />
              </Field>
              <Field label="Website">
                <Input type="url" value={form.websiteUrl} onChange={(e) => set("websiteUrl", e.target.value)} placeholder="https://" />
              </Field>
              <Field label="Support email">
                <Input type="email" value={form.supportEmail} onChange={(e) => set("supportEmail", e.target.value)} />
              </Field>
              <Field label="Currency" hint="3-letter code, e.g. INR, USD.">
                <Input required maxLength={3} minLength={3} value={form.currency} onChange={(e) => set("currency", e.target.value.toUpperCase())} />
              </Field>
              <Field label="Timezone" hint="IANA name, e.g. Asia/Kolkata.">
                <Input required value={form.timezone} onChange={(e) => set("timezone", e.target.value)} />
              </Field>
              <Field label="Return window (days)" hint="Used when the assistant checks return eligibility.">
                <Input type="number" min={0} max={365} value={form.returnWindowDays} onChange={(e) => set("returnWindowDays", Number(e.target.value))} />
              </Field>
              <div className="sm:col-span-2">
                <ErrorNote error={save.error} className="mb-3" />
                {admin && <div className="flex items-center gap-3"><Button type="submit" busy={save.busy}>Save</Button><Saved show={saved} /></div>}
              </div>
            </fieldset>
          </form>
        </Card>

        {store.role === "owner" && (
          <Card title="Delete store" description="Deletes all products, orders, conversations, tickets and documents. This can't be undone.">
            <Button variant="danger" onClick={() => setDeleting(true)}>Delete this store</Button>
          </Card>
        )}
      </div>
      <Modal
        open={deleting}
        onClose={() => setDeleting(false)}
        title={`Delete ${store.name}?`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleting(false)}>Cancel</Button>
            <Button
              variant="danger"
              disabled={confirmName !== store.name}
              busy={del.busy}
              onClick={async () => {
                const ok = await del.run(async () => { await api(`/stores/${store.id}`, { method: "DELETE" }); return true; });
                if (ok) router.replace("/stores");
              }}
            >
              Delete permanently
            </Button>
          </>
        }
      >
        <Field label={`Type "${store.name}" to confirm`}>
          <Input value={confirmName} onChange={(e) => setConfirmName(e.target.value)} />
        </Field>
        <ErrorNote error={del.error} />
      </Modal>
    </div>
  );
}
