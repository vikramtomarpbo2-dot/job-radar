import type { Metadata } from "next";
import { APP_NAME } from "@/lib/brand";
import { LogoMark } from "@/components/logo-mark";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Set a new password" };

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string; error?: string }> }) {
  const { token, error } = await searchParams;
  return (
    <main className="mx-auto flex min-h-dvh max-w-[460px] flex-col justify-center px-5">
      <span className="mb-8 flex items-center gap-2.5">
        <span className="grid h-9 w-9 place-items-center rounded-[11px] border border-[var(--stroke-strong)] bg-[linear-gradient(150deg,#1a1236,#0b0b12)]"><LogoMark size={24} /></span>
        <span className="font-display text-[17px] leading-none">{APP_NAME}</span>
      </span>
      <h1 className="reveal font-display text-[2rem] leading-tight">Set a <span className="text-pop">new password</span></h1>
      <p className="reveal mt-2 text-muted" style={{ "--d": 1 } as React.CSSProperties}>Choose a password with at least 12 characters.</p>
      <ResetForm token={token ?? ""} linkError={Boolean(error) || !token} />
    </main>
  );
}
