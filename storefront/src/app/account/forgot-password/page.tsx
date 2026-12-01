import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard, AuthField, AuthForm, FormError, one, type Search } from "@/components/auth-form";

export const metadata: Metadata = { title: "Forgot your password?" };

const ERRORS: Record<string, string> = {
  invalid: "Enter a valid email.",
  too_many: "Too many requests. Wait a while and try again.",
  failed: "We couldn't send the email right now. Please try again.",
};

export default async function ForgotPassword({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  return (
    <AuthCard title="Forgot your password?" intro="Enter your email and we'll send you a link to set a new one.">
      <FormError message={ERRORS[one(params, "error")]} />
      <AuthForm action="/account/request-reset" submit="Send reset link">
        <AuthField label="Email" name="email" type="email" autoComplete="email" />
      </AuthForm>
      <p className="mt-5 text-center text-sm text-slate-600">
        <Link href="/account" className="hover:text-slate-900">Back to sign in</Link>
      </p>
    </AuthCard>
  );
}
