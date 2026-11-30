"use client";

import { Eye, EyeOff, ExternalLink, MessageCircle } from "lucide-react";
import { type FormEvent, useState } from "react";
import { canAdmin, useStore } from "@/components/session";
import { CodeBlock, Saved } from "@/components/settings/common";
import { Button, ButtonLink, Card, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner, Textarea, Toggle } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import type { Store, WidgetSettings } from "@/lib/types";

function LauncherPreview({ s }: { s: WidgetSettings }) {
  return (
    <div className="relative h-40 overflow-hidden rounded-md bg-slate-100 ring-1 ring-slate-200">
      <div className="space-y-2 p-4">
        <div className="h-3 w-1/2 rounded bg-slate-200" />
        <div className="h-3 w-3/4 rounded bg-slate-200" />
        <div className="h-3 w-2/3 rounded bg-slate-200" />
      </div>
      <div className={`absolute bottom-4 ${s.position === "left" ? "left-4" : "right-4"}`}>
        <span className="inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium text-white shadow-lg" style={{ backgroundColor: s.color }}>
          <MessageCircle className="size-4" /> {s.launcherText}
        </span>
      </div>
    </div>
  );
}

const identityExample = (secret: string) => `// On your server (never in the browser): sign the signed-in customer's email.
import crypto from "node:crypto";
const hash = crypto.createHmac("sha256", "${secret}").update(email.toLowerCase()).digest("hex");

<!-- In your page, before the loader script -->
<script>
  window.SupportWidget = { identity: { email: "<customer email>", name: "<name>", hash: "<hash>" } };
</script>`;

export default function WidgetPage() {
  const { store, setStore } = useStore();
  const admin = canAdmin(store);
  const owner = store.role === "owner";
  const [form, setForm] = useState<WidgetSettings>(store.widgetSettings);
  const [domains, setDomains] = useState(store.allowedDomains.join("\n"));
  const [saved, setSaved] = useState<"look" | "domains" | null>(null);
  const [reveal, setReveal] = useState(false);
  const [rotating, setRotating] = useState<"widgetKey" | "identitySecret" | null>(null);
  const look = useAction();
  const dom = useAction();
  const rot = useAction();
  const { data: install, reload: reloadInstall } = useApi<{ widgetKey: string; snippet: string }>(`/stores/${store.id}/install`);

  async function saveLook(e: FormEvent) {
    e.preventDefault();
    const updated = await look.run(() => api<Store>(`/stores/${store.id}/widget-settings`, { method: "PATCH", body: form }));
    if (updated) { setStore(updated); setSaved("look"); }
  }

  async function saveDomains(e: FormEvent) {
    e.preventDefault();
    const allowedDomains = domains.split(/[\n,]/).map((d) => d.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "")).filter(Boolean);
    const updated = await dom.run(() => api<Store>(`/stores/${store.id}`, { method: "PATCH", body: { allowedDomains } }));
    if (updated) { setStore(updated); setDomains(updated.allowedDomains.join("\n")); setSaved("domains"); }
  }

  async function rotate() {
    if (!rotating) return;
    const updated = await rot.run(() => api<Store>(`/stores/${store.id}/rotate/${rotating}`, { method: "POST" }));
    if (updated) { setStore(updated); await reloadInstall(); setRotating(null); }
  }

  const set = <K extends keyof WidgetSettings>(k: K, v: WidgetSettings[K]) => { setSaved(null); setForm((f) => ({ ...f, [k]: v })); };

  return (
    <div className="p-6 lg:p-8">
      <PageHeader
        title="Chat widget"
        description="The chat bubble shoppers see on your website."
        actions={<ButtonLink variant="secondary" href={`/demo/${store.widgetKey}`}><ExternalLink className="size-4" /> Preview on a demo shop page</ButtonLink>}
      />
      <div className="max-w-3xl space-y-6">
        <Card title="Install" description="Paste this before </body> on every page of your store.">
          {install ? <CodeBlock code={install.snippet} /> : <Spinner />}
        </Card>

        <Card title="Appearance">
          <form onSubmit={saveLook} className="grid gap-6 sm:grid-cols-2">
            <fieldset disabled={!admin} className="space-y-4">
              <Field label="Colour">
                <div className="flex gap-2">
                  <input type="color" value={form.color} onChange={(e) => set("color", e.target.value)} className="h-9 w-12 cursor-pointer rounded border border-slate-300" aria-label="Colour picker" />
                  <Input value={form.color} pattern="#[0-9a-fA-F]{6}" onChange={(e) => set("color", e.target.value)} />
                </div>
              </Field>
              <Field label="Position">
                <Select value={form.position} onChange={(e) => set("position", e.target.value as WidgetSettings["position"])}>
                  <option value="right">Bottom right</option>
                  <option value="left">Bottom left</option>
                </Select>
              </Field>
              <Field label="Button text">
                <Input required maxLength={40} value={form.launcherText} onChange={(e) => set("launcherText", e.target.value)} />
              </Field>
              <Toggle checked={form.voiceEnabled} onChange={(v) => set("voiceEnabled", v)} label="Voice" hint="Let shoppers talk to the assistant." />
              <ErrorNote error={look.error} />
              {admin && <div className="flex items-center gap-3"><Button type="submit" busy={look.busy}>Save</Button><Saved show={saved === "look"} /></div>}
            </fieldset>
            <div>
              <p className="mb-1.5 text-sm font-medium text-slate-700">Preview</p>
              <LauncherPreview s={form} />
            </div>
          </form>
        </Card>

        <Card title="Allowed websites" description="The widget only loads on these domains (one per line, e.g. shop.example.com or *.example.com). Leave empty to allow any site while testing.">
          <form onSubmit={saveDomains} className="space-y-3">
            <Textarea rows={3} disabled={!admin} value={domains} onChange={(e) => { setDomains(e.target.value); setSaved(null); }} placeholder="shop.example.com" />
            <ErrorNote error={dom.error} />
            {admin && <div className="flex items-center gap-3"><Button type="submit" busy={dom.busy}>Save domains</Button><Saved show={saved === "domains"} /></div>}
          </form>
        </Card>

        {admin && store.identitySecret && (
          <Card title="Verified customers (optional)" description="If shoppers are signed in on your site, vouch for them so they can see their orders without a one-time code.">
            <div className="space-y-4">
              <Field label="Identity secret" hint="Keep this on your server. Anyone with it can sign in as any of your customers in the chat.">
                <div className="flex gap-2">
                  <Input readOnly value={reveal ? store.identitySecret : "•".repeat(32)} className="font-mono" />
                  <Button type="button" variant="secondary" onClick={() => setReveal(!reveal)} aria-label={reveal ? "Hide secret" : "Show secret"}>
                    {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </Button>
                </div>
              </Field>
              <CodeBlock code={identityExample(reveal ? store.identitySecret : "<identity secret>")} />
            </div>
          </Card>
        )}

        {owner && (
          <Card title="Rotate keys" description="Use this if a key leaked.">
            <div className="flex flex-wrap gap-3">
              <Button variant="secondary" onClick={() => setRotating("widgetKey")}>New widget key</Button>
              <Button variant="secondary" onClick={() => setRotating("identitySecret")}>New identity secret</Button>
            </div>
          </Card>
        )}
      </div>

      <Modal
        open={rotating !== null}
        onClose={() => setRotating(null)}
        title={rotating === "widgetKey" ? "Create a new widget key?" : "Create a new identity secret?"}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRotating(null)}>Cancel</Button>
            <Button variant="danger" busy={rot.busy} onClick={rotate}>Rotate</Button>
          </>
        }
      >
        <p className="text-sm text-slate-600">
          {rotating === "widgetKey"
            ? "The current snippet stops working right away. Update the script tag on your website with the new one."
            : "Signatures made with the old secret stop working. Update the secret on your server."}
        </p>
        <ErrorNote error={rot.error} />
      </Modal>
    </div>
  );
}
