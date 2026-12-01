import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard, AuthForm, FormError, one, type Search } from "@/components/auth-form";

export const metadata: Metadata = { title: "Confirm your email" };

/**
 * The page an emailed sign-up link opens. Confirming takes a click (a POST), so mail
 * scanners that open links don't use it up.
 */
export default async function Verify({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  const token = one(params, "token");
  const error = one(params, "error");

  if (!token || error === "invalid") {
    return (
      <AuthCard title="Link expired">
        <FormError message="This link has expired or has already been used." />
        <p className="mt-5 text-sm text-slate-600">
          <Link href="/account/create" className="font-medium text-slate-900 underline underline-offset-2">Sign up again</Link> to get a new one, or{" "}
          <Link href="/account" className="font-medium text-slate-900 underline underline-offset-2">sign in</Link> if your account is already set up.
        </p>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Confirm your email" intro="One click and your account is ready.">
      <FormError message={error === "failed" ? "We couldn't confirm your email right now. Please try again." : null} />
      <AuthForm action="/account/confirm-email" submit="Confirm and sign in">
        <input type="hidden" name="token" value={token} />
      </AuthForm>
    </AuthCard>
  );
}
