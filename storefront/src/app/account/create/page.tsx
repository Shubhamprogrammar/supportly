import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthCard, AuthField, AuthForm, FormError, one, type Search } from "@/components/auth-form";
import { currentShopper } from "@/lib/session";

export const metadata: Metadata = { title: "Create an account" };

const ERRORS: Record<string, string> = {
  too_many: "Too many requests. Wait a while and try again.",
  failed: "We couldn't create your account right now. Please try again.",
};

export default async function CreateAccount({ searchParams }: { searchParams: Promise<Search> }) {
  const [params, shopper] = await Promise.all([searchParams, currentShopper()]);
  if (shopper) redirect("/account");
  const error = one(params, "error");

  return (
    <AuthCard
      title="Create an account"
      intro={<>Already have one? <Link href="/account" className="font-medium text-slate-900 underline underline-offset-2">Sign in</Link>. Orders you placed before with the same email will show up in your account.</>}
    >
      <FormError message={error === "invalid" ? one(params, "message").slice(0, 200) || "Please check the form." : ERRORS[error]} />
      <AuthForm action="/account/sign-up" submit="Create account">
        <AuthField label="Full name" name="name" autoComplete="name" minLength={2} maxLength={100} />
        <AuthField label="Email" name="email" type="email" autoComplete="email" hint="We'll send a link to confirm it." />
        <AuthField label="Password" name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} hint="At least 8 characters." />
      </AuthForm>
    </AuthCard>
  );
}
