import type { Metadata } from "next";
import { APP_NAME } from "@/lib/brand";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Set a new password" };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token, error } = await searchParams;
  return (
    <main className="mx-auto flex min-h-dvh max-w-[480px] flex-col justify-center px-5">
      <span className="mb-6 flex items-center gap-2.5">
        <img src="/icon-192.png" alt="" width={42} height={42} className="rounded-[14px]" />
        <span className="font-display text-[19px] leading-tight">{APP_NAME}</span>
      </span>
      <h1 className="font-display text-3xl">Set a new password</h1>
      <p className="mt-2 text-muted">Choose a password with at least 8 characters.</p>
      <ResetForm token={token ?? ""} linkError={Boolean(error) || !token} />
    </main>
  );
}
