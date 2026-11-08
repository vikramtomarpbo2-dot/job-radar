import type { Metadata } from "next";
import LoginForm from "./login-form";
import { RadarBackdrop } from "./radar-backdrop";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="relative grid min-h-dvh place-items-center px-4 py-10">
      <RadarBackdrop />
      <div className="glass-strong w-full max-w-[440px] rounded-[32px] p-7 md:p-9">
        <div className="mb-7 flex items-center gap-3">
          <img src="/icon.svg" alt="" width={42} height={42} className="rounded-2xl" />
          <span className="font-display text-2xl font-semibold tracking-tight">Job Finder</span>
        </div>
        <h1 className="font-display text-[2.1rem] font-semibold leading-[1.06] tracking-tight">
          Every new opening, ranked against your CV.
        </h1>
        <LoginForm initialError={error} />
      </div>
    </main>
  );
}
