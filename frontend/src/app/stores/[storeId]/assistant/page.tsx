"use client";

import { type FormEvent, useState } from "react";
import { canAdmin, useStore } from "@/components/session";
import { Saved } from "@/components/settings/common";
import { Button, Card, ErrorNote, Field, Input, PageHeader, Select, Textarea, Toggle } from "@/components/ui";
import { Playground } from "@/components/widget/playground";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import type { AiSettings, Store } from "@/lib/types";

export default function AssistantPage() {
  const { store, setStore } = useStore();
  const admin = canAdmin(store);
  const [form, setForm] = useState<AiSettings>(store.aiSettings);
  const [topics, setTopics] = useState(store.aiSettings.bannedTopics.join("\n"));
  const [saved, setSaved] = useState(false);
  const { busy, error, run } = useAction();
  const set = <K extends keyof AiSettings>(key: K, value: AiSettings[K]) => {
    setSaved(false);
    setForm((f) => ({ ...f, [key]: value }));
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    const body = {
      ...form,
      bannedTopics: topics.split("\n").map((t) => t.trim()).filter(Boolean),
      businessHours: form.businessHours?.trim() || null,
    };
    const updated = await run(() => api<Store>(`/stores/${store.id}/ai-settings`, { method: "PATCH", body }));
    if (updated) {
      setStore(updated);
      setSaved(true);
    }
  }

  const toggleAction = (action: "returns" | "cancellations", on: boolean) =>
    set("allowedActions", on ? [...new Set([...form.allowedActions, action])] : form.allowedActions.filter((a) => a !== action));

  return (
    <div className="p-6 lg:p-8">
      <PageHeader title="AI settings" description="How your assistant talks to shoppers and what it may do on its own." />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,48rem)_minmax(0,1fr)]">
        <form onSubmit={save} className="space-y-6">
          <fieldset disabled={!admin} className="space-y-6">
            <Card title="Identity and tone">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Assistant name">
                  <Input required maxLength={40} value={form.assistantName} onChange={(e) => set("assistantName", e.target.value)} />
                </Field>
                <Field label="Tone">
                  <Select value={form.tone} onChange={(e) => set("tone", e.target.value as AiSettings["tone"])}>
                    <option value="friendly">Friendly</option>
                    <option value="professional">Professional</option>
                    <option value="concise">Concise</option>
                  </Select>
                </Field>
                <Field label="Greeting" hint="The first message in every new chat. Leave empty for none." className="sm:col-span-2">
                  <Input maxLength={300} value={form.greeting} onChange={(e) => set("greeting", e.target.value)} />
                </Field>
              </div>
            </Card>

            <Card title="Store guidelines" description="Extra instructions in your own words: wording, offers to mention, things to avoid. Safety and honesty rules always come first.">
              <div className="space-y-4">
                <Field label="Custom instructions">
                  <Textarea rows={6} maxLength={4000} value={form.customInstructions} onChange={(e) => set("customInstructions", e.target.value)} placeholder="Always greet with Namaste. Mention free shipping above Rs 999 when relevant." />
                </Field>
                <Field label="Topics to avoid" hint="One per line. The assistant politely declines these.">
                  <Textarea rows={3} value={topics} onChange={(e) => { setTopics(e.target.value); setSaved(false); }} placeholder={"Competitor prices\nPolitics"} />
                </Field>
              </div>
            </Card>

            <Card title="Actions" description="Changes always need the shopper's confirmation in the chat.">
              <div className="divide-y divide-slate-100">
                <Toggle checked={form.allowedActions.includes("returns")} onChange={(v) => toggleAction("returns", v)} label="Start returns" hint="Checks your return window first." />
                <Toggle checked={form.allowedActions.includes("cancellations")} onChange={(v) => toggleAction("cancellations", v)} label="Cancel orders" hint="Only before they ship." />
                <Toggle checked={form.memoryEnabled} onChange={(v) => set("memoryEnabled", v)} label="Remember shoppers" hint="Past issues and preferences carry over to their next chat." />
              </div>
            </Card>

            <Card title="Handoff to your team">
              <div className="space-y-4">
                <Toggle checked={form.handoffEnabled} onChange={(v) => set("handoffEnabled", v)} label="Allow handoff to a person" hint="Shoppers can ask for a person, and the assistant hands over when it can't help." />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Support hours" hint="Told to shoppers when they're handed over.">
                    <Input maxLength={200} value={form.businessHours ?? ""} onChange={(e) => set("businessHours", e.target.value)} placeholder="Mon–Sat, 10am–7pm" />
                  </Field>
                  <Field label="Hand over after unhappy replies" hint="0 turns this off.">
                    <Input type="number" min={0} max={10} value={form.maxFailedReplies} onChange={(e) => set("maxFailedReplies", Number(e.target.value))} />
                  </Field>
                </div>
              </div>
            </Card>
          </fieldset>
          <ErrorNote error={error} />
          {admin ? (
            <div className="flex items-center gap-3">
              <Button type="submit" busy={busy}>Save settings</Button>
              <Saved show={saved} />
            </div>
          ) : (
            <p className="text-sm text-slate-500">Only admins can change these settings.</p>
          )}
        </form>

        <div className="xl:sticky xl:top-6 xl:self-start">
          <Card title="Test your assistant" description="Chat as a test shopper (verified as test@example.com). Test chats don't count towards your plan.">
            <Playground />
          </Card>
        </div>
      </div>
    </div>
  );
}
