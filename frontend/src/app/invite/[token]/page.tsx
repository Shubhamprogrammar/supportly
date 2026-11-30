"use client";

import { useParams, useRouter } from "next/navigation";
import { RequireSession, useSession } from "@/components/session";
import { Button, ErrorNote } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";

function Accept() {
  const { token } = useParams<{ token: string }>();
  const { user } = useSession();
  const router = useRouter();
  const { busy, error, run } = useAction();
  return (
    <div className="mx-auto mt-24 max-w-sm rounded-lg bg-white p-6 text-center shadow-sm ring-1 ring-slate-200">
      <h1 className="text-lg font-semibold">Join the team</h1>
      <p className="mt-2 text-sm text-slate-500">You&apos;re signed in as {user.email}.</p>
      <ErrorNote error={error} className="mt-4 text-left" />
      <Button
        className="mt-5 w-full"
        busy={busy}
        onClick={async () => {
          const result = await run(() => api<{ storeId: string }>(`/invites/${token}/accept`, { method: "POST" }));
          if (result) router.replace(`/stores/${result.storeId}/inbox`);
        }}
      >
        Accept invite
      </Button>
    </div>
  );
}

export default function InvitePage() {
  return (
    <RequireSession>
      <Accept />
    </RequireSession>
  );
}
