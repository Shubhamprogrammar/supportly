"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { Button, ErrorNote, Field, Input } from "./ui";

/** Sign-in and sign-up. After success, goes to `?next=` (same-origin paths only) or /stores. */
export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [form, setForm] = useState({ name: "", email: "", password: "" });

  async function submit(e: FormEvent) {
    e.preventDefault();
    const ok = await run(() =>
      api(mode === "login" ? "/auth/sign-in" : "/auth/register", {
        body: mode === "login" ? { email: form.email, password: form.password } : form,
      }),
    );
    if (ok) {
      const next = new URLSearchParams(window.location.search).get("next");
      router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/stores");
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">{mode === "login" ? "Sign in" : "Create your account"}</h1>
        <p className="mt-1 text-sm text-slate-500">{mode === "login" ? "Welcome back." : "Set up AI support for your store in minutes."}</p>
      </div>
      {mode === "register" && (
        <Field label="Your name">
          <Input required autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
      )}
      <Field label="Email">
        <Input type="email" required autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
      </Field>
      <Field label="Password" hint={mode === "register" ? "At least 8 characters." : undefined}>
        <Input
          type="password"
          required
          minLength={mode === "register" ? 8 : 1}
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
        />
      </Field>
      <ErrorNote error={error} />
      <Button type="submit" busy={busy} className="w-full py-2.5">
        {mode === "login" ? "Sign in" : "Create account"}
      </Button>
      <p className="text-center text-sm text-slate-500">
        {mode === "login" ? (
          <>No account? <Link className="font-medium text-brand-600" href="/register">Sign up</Link></>
        ) : (
          <>Already have one? <Link className="font-medium text-brand-600" href="/login">Sign in</Link></>
        )}
      </p>
    </form>
  );
}
