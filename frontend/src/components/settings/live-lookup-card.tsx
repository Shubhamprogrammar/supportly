"use client";

import { KeyRound, RadioTower } from "lucide-react";
import { type FormEvent, useState } from "react";
import { CopyButton } from "@/components/settings/common";
import { Badge, Button, Card, ErrorNote, Field, Input, Spinner, Toggle } from "@/components/ui";
import { api } from "@/lib/api";
import { date } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";

type Status = {
  configured: boolean;
  enabled: boolean;
  baseUrl: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
};
type TestResult = { ok: boolean; status: number | null; ms: number; error: string | null };

/**
 * Integrations → Live order lookup: the assistant fetches a shopper's orders from the store's own
 * system when asked, instead of the orders copied into Supportly (docs/live-lookup.md). The signing
 * secret is shown once, when it's created or replaced.
 */
export function LiveLookupCard({ storeId, owner }: { storeId: string; owner: boolean }) {
  const path = `/stores/${storeId}/integrations/live-lookup`;
  const { data, error, reload } = useApi<Status>(path);
  const [secret, setSecret] = useState<string | null>(null);
  const [test, setTest] = useState<TestResult | null>(null);
  const action = useAction();

  async function newSecret() {
    if (!confirm("Create a new signing secret? Your system must switch to it: the current one stops working immediately.")) return;
    const r = await action.run(() => api<{ secret: string }>(`${path}/secret`, { method: "POST" }));
    if (r) setSecret(r.secret);
  }

  async function runTest() {
    setTest(null);
    const r = await action.run(() => api<TestResult>(`${path}/test`, { method: "POST" }));
    if (r) setTest(r);
    await reload();
  }

  async function remove() {
    if (!confirm("Remove live order lookup? The assistant goes back to the orders stored in Supportly.")) return;
    await action.run(() => api(path, { method: "DELETE" }));
    setSecret(null);
    setTest(null);
    await reload();
  }

  return (
    <Card
      title={<span className="flex items-center gap-2"><RadioTower className="size-4 text-sky-600" /> Live order lookup</span>}
      description="When a shopper asks about an order, the assistant fetches it from your own system at that moment. Nothing is copied into Supportly."
    >
      <ErrorNote error={error ?? action.error} className="mb-4" />
      {!data ? (
        !error && <Spinner />
      ) : (
        <div className="space-y-4 text-sm">
          {owner ? (
            // Keyed by the saved values, so the form starts from them again after a save or removal.
            <SettingsForm
              key={`${data.baseUrl ?? ""}|${data.enabled}`}
              status={data}
              busy={action.busy}
              onSave={async (body) => {
                const saved = await action.run(() => api<Status & { secret?: string }>(path, { method: "PUT", body }));
                if (saved?.secret) setSecret(saved.secret);
                await reload();
              }}
            />
          ) : (
            <dl className="grid grid-cols-[8rem_1fr] gap-y-2">
              <dt className="text-slate-500">Status</dt>
              <dd>{data.configured && data.enabled ? <Badge color="green">on</Badge> : <Badge>off</Badge>}</dd>
              <dt className="text-slate-500">Base URL</dt>
              <dd className="break-all font-mono text-xs">{data.baseUrl ?? "—"}</dd>
            </dl>
          )}

          {secret && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-4">
              <p className="flex items-center gap-2 font-medium text-amber-900">
                <KeyRound className="size-4" /> Signing secret. Copy it to your server now: it won&apos;t be shown again.
              </p>
              <div className="mt-2 flex gap-2">
                <Input readOnly value={secret} className="font-mono text-xs" />
                <CopyButton text={secret} />
              </div>
            </div>
          )}

          {data.configured && (
            <>
              <dl className="grid grid-cols-[8rem_1fr] gap-y-2">
                <dt className="text-slate-500">Last success</dt>
                <dd>{data.lastSuccessAt ? date(data.lastSuccessAt, true) : "never"}</dd>
                {data.lastError && (
                  <>
                    <dt className="text-slate-500">Last error</dt>
                    <dd className="text-red-600">{data.lastError}</dd>
                  </>
                )}
              </dl>

              {test && (
                <p className={test.ok ? "text-emerald-700" : "text-red-600"}>
                  {test.ok
                    ? `Connected: your system answered ${test.status} in ${test.ms} ms.`
                    : `Failed${test.status ? ` (${test.status})` : ""} after ${test.ms} ms: ${test.error ?? "no answer"}`}
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" busy={action.busy} onClick={runTest}>Test connection</Button>
                {owner && <Button variant="secondary" onClick={newSecret}>New secret</Button>}
                {owner && <Button variant="secondary" onClick={remove}>Remove</Button>}
              </div>
            </>
          )}

          <p className="text-slate-500">
            Your system answers signed requests for a verified shopper&apos;s orders, cancellations and returns. The format and the
            signature check are in <code>docs/live-lookup.md</code> in the project; the <code>storefront/</code> app implements them
            (base URL <code>http://localhost:3001/api/supportly</code>).
            {!owner && " The store owner can change these settings."}
          </p>
        </div>
      )}
    </Card>
  );
}

function SettingsForm({
  status,
  busy,
  onSave,
}: {
  status: Status;
  busy: boolean;
  onSave: (body: { baseUrl: string; enabled: boolean }) => Promise<void>;
}) {
  const [baseUrl, setBaseUrl] = useState(status.baseUrl ?? "");
  const [enabled, setEnabled] = useState(status.configured ? status.enabled : true);

  async function submit(e: FormEvent) {
    e.preventDefault();
    await onSave({ baseUrl: baseUrl.trim().replace(/\/+$/, ""), enabled });
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <Field label="Base URL of your orders API" hint="Supportly calls {base}/orders?email=… and {base}/orders/{number}. Public https in production.">
        <Input
          required
          type="url"
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder="https://shop.example.com/api/supportly"
          className="font-mono text-xs"
        />
      </Field>
      <Toggle
        checked={enabled}
        onChange={setEnabled}
        label="Use live lookup"
        hint="On: the assistant, order verification, returns and cancellations use your system. Off: the orders stored in Supportly."
      />
      <Button type="submit" busy={busy}>{status.configured ? "Save" : "Save and create secret"}</Button>
    </form>
  );
}
