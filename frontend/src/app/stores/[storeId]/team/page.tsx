"use client";

import { Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { canAdmin, useSession, useStore } from "@/components/session";
import { CopyButton } from "@/components/settings/common";
import { Badge, Button, Card, ErrorNote, Field, Input, PageHeader, Select, Spinner, Table, Td } from "@/components/ui";
import { api } from "@/lib/api";
import { date } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import type { Member, Role } from "@/lib/types";

type Team = { members: Member[]; invites: Array<{ id: string; email: string; role: Role; expiresAt: string }> };

export default function TeamPage() {
  const { store } = useStore();
  const { user } = useSession();
  const admin = canAdmin(store);
  const owner = store.role === "owner";
  const { data, error, reload } = useApi<Team>(`/stores/${store.id}/members`);
  const [form, setForm] = useState({ email: "", role: "agent" as "agent" | "admin" });
  const [link, setLink] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const invite = useAction();
  const action = useAction();

  async function send(e: FormEvent) {
    e.preventDefault();
    setLink(null);
    setNotice(null);
    const r = await invite.run(() => api<{ added: boolean; inviteLink?: string }>(`/stores/${store.id}/members`, { body: form }));
    if (!r) return;
    setNotice(r.added ? `${form.email} already had an account and was added.` : `Invite sent to ${form.email}.`);
    if (r.inviteLink) setLink(r.inviteLink);
    setForm({ email: "", role: "agent" });
    await reload();
  }

  const act = (fn: () => Promise<unknown>) => action.run(async () => { await fn(); await reload(); });

  return (
    <div className="p-6 lg:p-8">
      <PageHeader title="Team" description="People who answer chats and manage this store." />
      <div className="max-w-3xl space-y-6">
        <Card>
          <ErrorNote error={error ?? action.error} />
          {!data ? (
            !error && <Spinner />
          ) : (
            <div className="-mx-5 -my-4">
              <Table head={["Name", "Email", "Role", "Joined", ""]}>
                {data.members.map((m) => (
                  <tr key={m.id}>
                    <Td className="font-medium text-slate-900">{m.name}{m.id === user.id && <span className="ml-1 text-slate-400">(you)</span>}</Td>
                    <Td>{m.email}</Td>
                    <Td>
                      {owner && m.id !== user.id ? (
                        <Select className="w-28 py-1" value={m.role} onChange={(e) => act(() => api(`/stores/${store.id}/members/${m.id}`, { method: "PATCH", body: { role: e.target.value } }))}>
                          <option value="owner">Owner</option>
                          <option value="admin">Admin</option>
                          <option value="agent">Agent</option>
                        </Select>
                      ) : (
                        <Badge>{m.role}</Badge>
                      )}
                    </Td>
                    <Td>{date(m.joinedAt)}</Td>
                    <Td className="text-right">
                      {admin && m.id !== user.id && (
                        <Button size="sm" variant="ghost" title="Remove" onClick={() => confirm(`Remove ${m.name} from ${store.name}?`) && act(() => api(`/stores/${store.id}/members/${m.id}`, { method: "DELETE" }))}>
                          <Trash2 className="size-3.5 text-red-600" />
                        </Button>
                      )}
                    </Td>
                  </tr>
                ))}
                {data.invites.map((i) => (
                  <tr key={i.id}>
                    <Td className="text-slate-400">Invited</Td>
                    <Td>{i.email}</Td>
                    <Td><Badge color="yellow">{i.role}</Badge></Td>
                    <Td className="text-slate-500">expires {date(i.expiresAt)}</Td>
                    <Td className="text-right">
                      {admin && <Button size="sm" variant="ghost" onClick={() => act(() => api(`/stores/${store.id}/invites/${i.id}`, { method: "DELETE" }))}>Revoke</Button>}
                    </Td>
                  </tr>
                ))}
              </Table>
            </div>
          )}
        </Card>

        {admin && (
          <Card title="Invite someone" description="Agents answer chats and tickets. Admins can also change settings, products and the knowledge base.">
            <form onSubmit={send} className="flex flex-wrap items-end gap-3">
              <Field label="Email" className="min-w-60 flex-1">
                <Input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </Field>
              <Field label="Role">
                <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as "agent" | "admin" })}>
                  <option value="agent">Agent</option>
                  <option value="admin">Admin</option>
                </Select>
              </Field>
              <Button type="submit" busy={invite.busy}>Send invite</Button>
            </form>
            <ErrorNote error={invite.error} className="mt-3" />
            {notice && <p className="mt-3 text-sm text-emerald-700">{notice}</p>}
            {link && (
              <div className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
                <p>Email isn&apos;t set up, so share this invite link yourself:</p>
                <div className="mt-2 flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate rounded bg-white px-2 py-1 text-xs">{link}</code>
                  <CopyButton text={link} />
                </div>
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}
