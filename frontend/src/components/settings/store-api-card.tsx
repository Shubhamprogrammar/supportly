"use client";

import { Code2, KeyRound } from "lucide-react";
import { useState } from "react";
import { CopyButton } from "@/components/settings/common";
import { Button, Card, ErrorNote, Field, Input, Spinner } from "@/components/ui";
import { api } from "@/lib/api";
import { date } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";

type KeyStatus = { enabled: false } | { enabled: true; keyPrefix: string; createdAt: string };
type NewKey = { key: string; keyPrefix: string; createdAt: string };

/**
 * Integrations → Custom website: the Store API key a store's own website uses to read the
 * catalogue and place orders (docs/store-api.md). The key is shown once, right after creating it.
 */
export function StoreApiCard({ storeId, owner }: { storeId: string; owner: boolean }) {
  const path = `/stores/${storeId}/integrations/store-api`;
  const { data, error, reload } = useApi<KeyStatus>(path);
  const [fresh, setFresh] = useState<NewKey | null>(null);
  const action = useAction();
  // Rendered only in the browser (after the session loads), so window is available.
  const baseUrl = typeof window === "undefined" ? "" : `${window.location.origin}/api/v1/store-api`;

  async function create() {
    if (data?.enabled && !confirm("Create a new key? The current key stops working immediately.")) return;
    const created = await action.run(() => api<NewKey>(path, { method: "POST" }));
    if (created) setFresh(created);
    await reload();
  }

  async function revoke() {
    if (!confirm("Revoke the key? Your website can no longer read products or place orders until you create a new one.")) return;
    await action.run(() => api(path, { method: "DELETE" }));
    setFresh(null);
    await reload();
  }

  return (
    <Card
      title={<span className="flex items-center gap-2"><Code2 className="size-4 text-indigo-600" /> Custom website</span>}
      description="Your own website's server reads your catalogue and places orders through the Store API, so the assistant knows about every order the moment it's placed."
    >
      <ErrorNote error={error ?? action.error} className="mb-4" />
      {!data ? (
        !error && <Spinner />
      ) : (
        <div className="space-y-4 text-sm">
          <Field label="API base URL" hint="Send the key as: Authorization: Bearer sk_…  (from your server only, never from browser code)">
            <div className="flex gap-2">
              <Input readOnly value={baseUrl} className="font-mono text-xs" />
              <CopyButton text={baseUrl} />
            </div>
          </Field>

          {fresh && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-4">
              <p className="flex items-center gap-2 font-medium text-amber-900"><KeyRound className="size-4" /> Your new key. Copy it now: it won&apos;t be shown again.</p>
              <div className="mt-2 flex gap-2">
                <Input readOnly value={fresh.key} className="font-mono text-xs" />
                <CopyButton text={fresh.key} />
              </div>
            </div>
          )}

          {data.enabled ? (
            <p className="text-slate-600">
              Active key <code className="rounded bg-slate-100 px-1.5 py-0.5">{data.keyPrefix}…</code>, created {date(data.createdAt, true)}.
            </p>
          ) : (
            <p className="text-slate-600">No key yet.</p>
          )}

          {owner ? (
            <div className="flex gap-2">
              <Button busy={action.busy} onClick={create}>{data.enabled ? "Create a new key" : "Create API key"}</Button>
              {data.enabled && <Button variant="secondary" onClick={revoke}>Revoke</Button>}
            </div>
          ) : (
            <p className="text-slate-500">The store owner can create or revoke the key.</p>
          )}

          <p className="text-slate-500">
            To show signed-in shoppers as verified in the chat, your server also needs the widget key and the identity secret
            (Chat widget page). The <code>storefront/</code> app in the project is a complete example.
          </p>
        </div>
      )}
    </Card>
  );
}
