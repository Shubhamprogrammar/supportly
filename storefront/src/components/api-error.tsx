import { AlertTriangle } from "lucide-react";
import { StoreApiError } from "@/lib/store-api";

/** For the developer setting this up: what's wrong and which setting fixes it. */
export function ApiErrorNotice({ error }: { error: unknown }) {
  const e = error instanceof StoreApiError ? error : null;
  const hint =
    e?.code === "missing_key" || e?.status === 401
      ? "Create a key in the Supportly dashboard (Integrations → Custom website) and set SUPPORTLY_STORE_API_KEY in storefront/.env.local, then restart."
      : e?.code === "unreachable"
        ? "Start the Supportly backend, or set SUPPORTLY_API_URL in storefront/.env.local to where it runs."
        : "Check the backend logs.";
  return (
    <div className="mx-auto max-w-xl px-5 py-24">
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
        <p className="flex items-center gap-2 font-semibold text-amber-900"><AlertTriangle className="size-5" /> The shop can&apos;t load right now</p>
        <p className="mt-2 text-sm text-amber-900/80">{e?.message ?? "Unexpected error."}</p>
        <p className="mt-3 text-sm text-amber-900/80">{hint}</p>
      </div>
    </div>
  );
}
