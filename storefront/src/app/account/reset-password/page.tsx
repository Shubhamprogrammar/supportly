import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard, AuthField, AuthForm, FormError, one, type Search } from "@/components/auth-form";
import { resetTokenValid, tokenField } from "@/lib/accounts";

export const metadata: Metadata = { title: "Set a new password" };

export default async function ResetPassword({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  const token = tokenField.safeParse(one(params, "token"));
  const error = one(params, "error");
  const valid = token.success && error !== "expired" && (await resetTokenValid(token.data).catch(() => true));

  if (!valid) {
    return (
      <AuthCard title="Link expired">
        <FormError message="This reset link has expired or has already been used." />
        <p className="mt-5 text-sm text-slate-600">
          <Link href="/account/forgot-password" className="font-medium text-slate-900 underline underline-offset-2">Ask for a new link</Link>.
        </p>
      </AuthCard>
    );
  }

  const message =
    error === "invalid" ? one(params, "message").slice(0, 200) || "Please check the form." : error === "failed" ? "We couldn't change your password right now. Please try again." : null;

  return (
    <AuthCard title="Set a new password">
      <FormError message={message} />
      <AuthForm action="/account/set-password" submit="Save password and sign in">
        <input type="hidden" name="token" value={token.data} />
        <AuthField label="New password" name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} hint="At least 8 characters." />
        <AuthField label="Confirm new password" name="confirm" type="password" autoComplete="new-password" minLength={8} maxLength={128} />
      </AuthForm>
    </AuthCard>
  );
}
