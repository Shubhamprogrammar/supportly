import { MailCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard, one, type Search } from "@/components/auth-form";

export const metadata: Metadata = { title: "Check your email" };

export default async function CheckEmail({ searchParams }: { searchParams: Promise<Search> }) {
  const reset = one(await searchParams, "for") === "reset";
  return (
    <AuthCard title="Check your email">
      <div className="mt-6 rounded-2xl bg-white p-6 text-sm text-slate-600 shadow-sm ring-1 ring-slate-200">
        <MailCheck className="mb-3 size-8 text-slate-900" />
        {reset ? (
          <p>If there&apos;s an account for that email, we&apos;ve sent a link to set a new password. It works for 60 minutes.</p>
        ) : (
          <p>We&apos;ve sent you a link to confirm your email. Open it to finish creating your account. It works for 24 hours.</p>
        )}
        <p className="mt-3">Nothing there? Check your spam folder, or <Link href={reset ? "/account/forgot-password" : "/account/create"} className="font-medium text-slate-900 underline underline-offset-2">try again</Link>.</p>
      </div>
    </AuthCard>
  );
}
