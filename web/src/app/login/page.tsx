import type { Metadata } from "next";
import LoginForm from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-[420px]">
        <div className="mb-8 flex items-center gap-3">
          <img src="/icon.svg" alt="" width={44} height={44} className="rounded-2xl" />
          <span className="font-display text-2xl font-semibold tracking-tight">Job Finder</span>
        </div>
        <h1 className="font-display text-[2.4rem] font-semibold leading-[1.05] tracking-tight">
          Every new opening, ranked against your CV.
        </h1>
        <p className="mt-4 text-muted">
          Sign in with your email. We send a one-time link, no password needed.
        </p>
        <LoginForm initialError={error} />
      </div>
    </main>
  );
}
