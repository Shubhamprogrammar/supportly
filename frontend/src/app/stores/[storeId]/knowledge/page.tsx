"use client";

import { BookOpen, FileText, Globe, Plus, RefreshCw, Search, Trash2, Type } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { canAdmin, useStore } from "@/components/session";
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, Modal, PageHeader, Spinner, StatusBadge, Table, Tabs, Td, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import { date } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import type { KnowledgeDocument } from "@/lib/types";

type Hit = { document_title: string; heading: string | null; content: string; score: number; keyword_match: boolean };
const SOURCE_ICON = { file: FileText, url: Globe, text: Type };

function AddDocument({ storeId, open, onClose, onAdded }: { storeId: string; open: boolean; onClose: () => void; onAdded: () => void }) {
  const [tab, setTab] = useState<"file" | "url" | "text">("file");
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const { busy, error, run, setError } = useAction();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const base = `/stores/${storeId}/knowledge`;
    const done = await run(async () => {
      if (tab === "file") {
        if (!file) throw new Error("Choose a file.");
        const form = new FormData();
        form.append("file", file);
        if (title) form.append("title", title);
        return api(`${base}/file`, { form });
      }
      if (tab === "url") return api(`${base}/url`, { body: { url, ...(title ? { title } : {}) } });
      return api(`${base}/text`, { body: { title, text } });
    });
    if (done) {
      setFile(null);
      setTitle("");
      setUrl("");
      setText("");
      onAdded();
      onClose();
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a document"
      wide
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="add-doc" busy={busy}>Add document</Button>
        </>
      }
    >
      <Tabs
        value={tab}
        onChange={(v) => { setTab(v); setError(undefined); }}
        options={[
          { value: "file", label: "Upload file" },
          { value: "url", label: "Web page" },
          { value: "text", label: "Paste text" },
        ]}
      />
      <form id="add-doc" onSubmit={submit} className="space-y-4">
        {tab === "file" && (
          <Field label="File" hint="PDF, Markdown, text or HTML, up to 10 MB.">
            <Input type="file" accept=".pdf,.md,.markdown,.txt,.html,.htm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Field>
        )}
        {tab === "url" && (
          <Field label="Page URL" hint="A public page such as your returns or shipping policy.">
            <Input type="url" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://yourstore.com/pages/returns" />
          </Field>
        )}
        <Field label={tab === "text" ? "Title" : "Title (optional)"}>
          <Input required={tab === "text"} maxLength={300} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Return policy" />
        </Field>
        {tab === "text" && (
          <Field label="Text" hint="Use # headings to split sections; it helps the assistant find the right part.">
            <Textarea required rows={10} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
        )}
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

function TestSearch({ storeId }: { storeId: string }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const { busy, error, run } = useAction();
  return (
    <Card title="Test search" description="See which passages the assistant would read for a question.">
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => api<{ results: Hit[] }>(`/stores/${storeId}/knowledge/search`, { body: { query, limit: 5 } }));
          if (r) setHits(r.results);
        }}
      >
        <Input required value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Can I return sale items?" />
        <Button type="submit" busy={busy}><Search className="size-4" /> Search</Button>
      </form>
      <ErrorNote error={error} className="mt-3" />
      {hits && (
        <ul className="mt-4 space-y-3">
          {hits.length === 0 && <li className="text-sm text-slate-500">Nothing matches. The assistant would say it isn&apos;t sure and offer a person.</li>}
          {hits.map((h, i) => (
            <li key={i} className="rounded-md bg-slate-50 p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{h.document_title}</span>
                {h.heading && <span className="text-slate-500">· {h.heading}</span>}
                <span className="ml-auto flex gap-1.5">
                  {h.keyword_match && <Badge color="green">keyword match</Badge>}
                  <Badge>score {h.score.toFixed(3)}</Badge>
                </span>
              </div>
              <p className="mt-1.5 line-clamp-4 text-slate-600 chat-text">{h.content}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function KnowledgePage() {
  const { store } = useStore();
  const admin = canAdmin(store);
  const { data: docs, error, reload } = useApi<KnowledgeDocument[]>(`/stores/${store.id}/knowledge`);
  const [open, setOpen] = useState(false);
  const action = useAction();
  const processing = docs?.some((d) => d.status === "processing");

  useEffect(() => {
    if (!processing) return;
    const timer = setInterval(() => void reload(), 3000);
    return () => clearInterval(timer);
  }, [processing, reload]);

  return (
    <div className="p-6 lg:p-8">
      <PageHeader
        title="Knowledge base"
        description="Your policies, FAQs and guides. The assistant answers store questions only from these documents, and says so when they don't cover something."
        actions={admin && <Button onClick={() => setOpen(true)}><Plus className="size-4" /> Add document</Button>}
      />
      <div className="space-y-6">
        <Card>
          <ErrorNote error={error ?? action.error} />
          {!docs ? (
            !error && <Spinner />
          ) : docs.length === 0 ? (
            <Empty icon={<BookOpen className="size-10" />} title="No documents yet">
              Add your return policy, shipping information and FAQs so the assistant can answer from them.
            </Empty>
          ) : (
            <div className="-mx-5 -my-4">
              <Table head={["Document", "Status", "Sections", "Used", "Added", ""]}>
                {docs.map((d) => {
                  const Icon = SOURCE_ICON[d.source_type];
                  return (
                    <tr key={d.id}>
                      <Td>
                        <div className="flex items-center gap-2">
                          <Icon className="size-4 shrink-0 text-slate-400" />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-slate-900">{d.title}</p>
                            {d.source_ref && <p className="max-w-xs truncate text-xs text-slate-500">{d.source_ref}</p>}
                          </div>
                        </div>
                      </Td>
                      <Td>
                        <StatusBadge status={d.status} />
                        {d.error && <p className="mt-1 max-w-xs whitespace-normal text-xs text-red-600">{d.error}</p>}
                      </Td>
                      <Td className="tabular-nums">{d.chunk_count}</Td>
                      <Td className="tabular-nums">{d.times_used}×</Td>
                      <Td>{date(d.created_at)}</Td>
                      <Td className="text-right">
                        {admin && (
                          <span className="inline-flex gap-1">
                            <Button size="sm" variant="ghost" title="Re-index" onClick={() => action.run(async () => { await api(`/stores/${store.id}/knowledge/${d.id}/reindex`, { method: "POST" }); await reload(); })}>
                              <RefreshCw className="size-3.5" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Delete"
                              onClick={() => {
                                if (!confirm(`Delete "${d.title}"? The assistant will stop using it.`)) return;
                                void action.run(async () => { await api(`/stores/${store.id}/knowledge/${d.id}`, { method: "DELETE" }); await reload(); });
                              }}
                            >
                              <Trash2 className="size-3.5 text-red-600" />
                            </Button>
                          </span>
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </Table>
            </div>
          )}
        </Card>
        <TestSearch storeId={store.id} />
      </div>
      <AddDocument storeId={store.id} open={open} onClose={() => setOpen(false)} onAdded={() => void reload()} />
    </div>
  );
}
