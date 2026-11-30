"use client";

import { Package, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { CsvImportModal } from "@/components/catalog/csv-import";
import { canAdmin, useStore } from "@/components/session";
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, Modal, PageHeader, Spinner, Table, Td, Textarea, Toggle } from "@/components/ui";
import { api } from "@/lib/api";
import { money } from "@/lib/format";
import { useAction, useApi } from "@/lib/hooks";
import type { Product } from "@/lib/types";

type Form = { sku: string; title: string; description: string; category: string; price: string; stock: string; url: string; imageUrl: string; active: boolean };
const empty: Form = { sku: "", title: "", description: "", category: "", price: "", stock: "0", url: "", imageUrl: "", active: true };

export default function ProductsPage() {
  const { store } = useStore();
  const admin = canAdmin(store);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const path = `/stores/${store.id}/products${query ? `?q=${encodeURIComponent(query)}` : ""}`;
  const { data, error, reload } = useApi<Product[]>(path);
  const [editing, setEditing] = useState<Product | "new" | null>(null);
  const [form, setForm] = useState<Form>(empty);
  const [importing, setImporting] = useState(false);
  const save = useAction();

  function open(p: Product | "new") {
    setEditing(p);
    save.setError(undefined);
    setForm(
      p === "new"
        ? empty
        : { sku: p.sku, title: p.title, description: p.description, category: p.category ?? "", price: String(p.price), stock: String(p.stock), url: p.url ?? "", imageUrl: p.imageUrl ?? "", active: p.active },
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body = {
      sku: form.sku.trim(),
      title: form.title.trim(),
      description: form.description,
      category: form.category.trim() || null,
      price: Number(form.price),
      stock: Math.max(0, Math.trunc(Number(form.stock) || 0)),
      url: form.url.trim() || null,
      imageUrl: form.imageUrl.trim() || null,
      active: form.active,
    };
    const ok = await save.run(() =>
      editing === "new"
        ? api(`/stores/${store.id}/products`, { body })
        : api(`/stores/${store.id}/products/${(editing as Product).id}`, { method: "PATCH", body }),
    );
    if (ok) {
      setEditing(null);
      void reload();
    }
  }

  async function remove(p: Product) {
    if (!confirm(`Delete ${p.title} (${p.sku})?`)) return;
    await api(`/stores/${store.id}/products/${p.id}`, { method: "DELETE" });
    void reload();
  }

  return (
    <div className="p-6 lg:p-8">
      <PageHeader
        title="Products"
        description="The catalogue the assistant searches for prices, stock and recommendations."
        actions={
          admin && (
            <>
              <Button variant="secondary" onClick={() => setImporting(true)}><Upload className="size-4" /> Import CSV</Button>
              <Button onClick={() => open("new")}><Plus className="size-4" /> New product</Button>
            </>
          )
        }
      />
      <Card>
        <Input placeholder="Search by title, SKU or category" value={q} onChange={(e) => setQ(e.target.value)} className="mb-4 max-w-sm" />
        <ErrorNote error={error} />
        {!data ? (
          !error && <Spinner />
        ) : (
          <Table
            head={["Product", "SKU", "Category", "Price", "Stock", "Status", ""]}
            empty={data.length === 0 && <Empty icon={<Package className="size-10" />} title="No products">{query ? "Nothing matches your search." : "Add products or import a CSV."}</Empty>}
          >
            {data.map((p) => (
              <tr key={p.id}>
                <Td className="max-w-xs truncate font-medium text-slate-900">{p.title}</Td>
                <Td className="font-mono text-xs">{p.sku}</Td>
                <Td>{p.category ?? "—"}</Td>
                <Td className="tabular-nums">{money(p.price, store.currency)}</Td>
                <Td className="tabular-nums">{p.stock > 0 ? p.stock : <Badge color="red">Out of stock</Badge>}</Td>
                <Td>{p.active ? <Badge color="green">Active</Badge> : <Badge>Hidden</Badge>}</Td>
                <Td className="text-right">
                  {admin && (
                    <span className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => open(p)} aria-label="Edit"><Pencil className="size-4" /></Button>
                      <Button size="sm" variant="ghost" onClick={() => remove(p)} aria-label="Delete"><Trash2 className="size-4" /></Button>
                    </span>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === "new" ? "New product" : "Edit product"}
        wide
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
            <Button form="product-form" type="submit" busy={save.busy}>Save</Button>
          </>
        }
      >
        <form id="product-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <Field label="Title" className="sm:col-span-2"><Input required maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          <Field label="SKU"><Input required maxLength={64} value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} /></Field>
          <Field label="Category"><Input maxLength={100} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} /></Field>
          <Field label={`Price (${store.currency})`}><Input required type="number" min={0} step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></Field>
          <Field label="Stock"><Input type="number" min={0} step={1} value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} /></Field>
          <Field label="Description" className="sm:col-span-2" hint="The assistant uses this to answer questions and recommend products.">
            <Textarea rows={3} maxLength={5000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <Field label="Product page URL"><Input type="url" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} /></Field>
          <Field label="Image URL"><Input type="url" value={form.imageUrl} onChange={(e) => setForm({ ...form, imageUrl: e.target.value })} /></Field>
          <div className="sm:col-span-2"><Toggle checked={form.active} onChange={(v) => setForm({ ...form, active: v })} label="Active" hint="Hidden products aren't offered to shoppers." /></div>
          <ErrorNote error={save.error} className="sm:col-span-2" />
        </form>
      </Modal>

      <CsvImportModal
        open={importing}
        onClose={() => setImporting(false)}
        path={`/stores/${store.id}/products/import`}
        title="Import products"
        columns="sku,title,price[,description,category,stock,url,image_url,active]"
        onImported={() => void reload()}
      />
    </div>
  );
}
