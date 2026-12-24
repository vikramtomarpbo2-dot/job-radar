"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Mail, LockKeyhole, Eye, EyeOff } from "lucide-react";
import { createClient } from "@/lib/db/client";
import { JumpButton, type JumpPhase } from "@/components/jump-button";

const ERRORS: Record<string, string> = {
  "not-owner": "That email doesn't have access to Seeker’s Rest.",
  "link-expired": "That link expired. Tap “Forgot password?” to get a new one.",
};

export default function LoginForm({ initialError }: { initialError?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [phase, setPhase] = useState<JumpPhase>("idle");
  const [error, setError] = useState(initialError ? ERRORS[initialError] ?? "Sign-in failed. Try again." : "");
  const [resetSent, setResetSent] = useState(false);

  function fail(message: string) {
    setError(message);
    setPhase("err");
    setTimeout(() => setPhase("idle"), 450);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setPhase("busy");
    const backend = createClient();
    const { error } = await backend.auth.signIn.email({ email: email.trim().toLowerCase(), password });
    if (error) {
      fail(error.code === "INVALID_EMAIL_OR_PASSWORD" ? "Email or password is incorrect."
        : error.status === 0 ? "Can't reach the server. Check your connection and try again."
        : error.message ?? "Sign-in failed. Try again.");
      return;
    }
    const check = await fetch("/api/auth/check", { cache: "no-store" }).then((r) => r.json()).catch(() => ({ owner: false }));
    if (!check.owner) {
      await backend.auth.signOut();
      fail(ERRORS["not-owner"]);
      return;
    }
    setPhase("ok");
    setTimeout(() => { router.replace("/"); router.refresh(); }, 650);
  }

  async function forgot() {
    setError("");
    const addr = email.trim().toLowerCase();
    if (!addr) { setError("Type your email first, then tap “Forgot password?”."); return; }
    const { error } = await createClient().auth.requestPasswordReset({ email: addr, redirectTo: `${window.location.origin}/reset-password` });
    if (error) { setError(error.message ?? "Couldn't send the email. Try again in a minute."); return; }
    setResetSent(true);
  }

  return (
    <form onSubmit={submit} className="glass-strong ring-grad rounded-[18px] p-5 sm:p-7">
      <p className="font-display text-[22px] leading-tight">Welcome back</p>
      <p className="mt-1 text-sm text-muted">Sign in to open your job radar.</p>

      <label htmlFor="email" className="mt-5 block text-[13px] font-medium text-muted">Email</label>
      <div className="relative mt-1.5">
        <Mail size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
        <input id="email" type="email" required autoComplete="email" value={email}
          onChange={(e) => setEmail(e.target.value)} placeholder="you@gmail.com" className="field py-3 pl-11" />
      </div>

      <div className="mt-4 flex items-center justify-between">
        <label htmlFor="password" className="block text-[13px] font-medium text-muted">Password</label>
        <button type="button" onClick={forgot} className="text-xs font-medium text-[#b9a6ff] underline-offset-2 hover:underline">Forgot password?</button>
      </div>
      <div className="relative mt-1.5">
        <LockKeyhole size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
        <input id="password" type={show ? "text" : "password"} required autoComplete="current-password" value={password}
          onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" className="field py-3 pl-11 pr-12" />
        <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"}
          className="absolute right-2 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-faint hover:text-ink">
          {show ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </div>

      {resetSent && <p className="mt-3 text-sm text-good" role="status">Check your email (and spam) for a link to set a new password.</p>}
      {error && <p className="mt-3 text-sm text-rose" role="alert">{error}</p>}
      <JumpButton phase={phase} label="Sign in" busyLabel="Signing in…" okLabel="Welcome back" className="mt-6" />
    </form>
  );
}
