"use client";

import { useState } from "react";
import { Button, ErrorNote, Field, Modal, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";

/** Upload or paste a CSV and POST it as { csv } to `path`. Shows the import result. */
export function CsvImportModal({
  open,
  onClose,
  path,
  title,
  columns,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  path: string;
  title: string;
  columns: string;
  onImported: () => void;
}) {
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState<{ imported: number; errors: string[] } | null>(null);
  const { busy, error, run } = useAction();

  function close() {
    setCsv("");
    setResult(null);
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={title}
      wide
      footer={
        <>
          <Button variant="secondary" onClick={close}>Close</Button>
          <Button
            busy={busy}
            disabled={!csv.trim()}
            onClick={async () => {
              const r = await run(() => api<{ imported: number; errors: string[] }>(path, { body: { csv } }));
              if (r) {
                setResult(r);
                onImported();
              }
            }}
          >
            Import
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-600">
        Columns: <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">{columns}</code>. The first row must be the header.
      </p>
      <Field label="CSV file">
        <input
          type="file"
          accept=".csv,text/csv"
          className="block text-sm"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (file) setCsv(await file.text());
          }}
        />
      </Field>
      <Field label="Or paste CSV">
        <Textarea rows={8} className="font-mono text-xs" value={csv} onChange={(e) => setCsv(e.target.value)} />
      </Field>
      <ErrorNote error={error} />
      {result && (
        <div className="rounded-md bg-slate-50 px-3 py-2 text-sm">
          <p className="font-medium text-emerald-700">Imported {result.imported}.</p>
          {result.errors.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-xs text-red-700">
              {result.errors.map((e, i) => <li key={i}>{e}</li>)}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
}
