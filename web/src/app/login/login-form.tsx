"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Mail, LoaderCircle, LockKeyhole, Eye, EyeOff, LogIn } from "lucide-react";
import { createClient } from "@/lib/db/client";
import { btn, PillButtonInner } from "@/components/ui";
import { cn } from "@/lib/format";

const ERRORS: Record<string, string> = {
  "not-owner": "That email doesn't have access to Seeker’s Rest.",
  "link-expired": "That link expired. Tap “Forgot password?” to get a new one.",
};

export default function LoginForm({ initialError }: { initialError?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError ? ERRORS[initialError] ?? "Sign-in failed. Try again." : "");
  const [resetSent, setResetSent] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setBusy(true);
    const backend = createClient();
    const { error } = await backend.auth.signIn.email({ email: email.trim().toLowerCase(), password });
    if (error) {
      setBusy(false);
      setError(
        error.code === "INVALID_EMAIL_OR_PASSWORD" ? "Email or password is incorrect."
          : error.status === 0 ? "Can't reach the server. Check your connection and try again."
          : error.message ?? "Sign-in failed. Try again.",
      );
      return;
    }
    const check = await fetch("/api/auth/check", { cache: "no-store" }).then((r) => r.json()).catch(() => ({ owner: false }));
    if (!check.owner) {
      await backend.auth.signOut();
      setBusy(false);
      setError(ERRORS["not-owner"]);
      return;
    }
    router.replace("/");
    router.refresh();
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
    <form onSubmit={submit} className="glass-strong max-w-[440px] rounded-[30px] p-5 md:p-6">
      <label htmlFor="email" className="block text-sm font-semibold">Email</label>
      <div className="relative mt-2">
        <Mail size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
        <input id="email" type="email" required autoComplete="email" value={email}
          onChange={(e) => setEmail(e.target.value)} placeholder="you@gmail.com" className="field py-3 pl-12" />
      </div>

      <label htmlFor="password" className="mt-4 block text-sm font-semibold">Password</label>
      <div className="relative mt-2">
        <LockKeyhole size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
        <input id="password" type={show ? "text" : "password"} required autoComplete="current-password" value={password}
          onChange={(e) => setPassword(e.target.value)} className="field py-3 pl-12 pr-12" />
        <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"}
          className="absolute right-2 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-faint hover:text-ink">
          {show ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>

      <div className="mt-2 text-right">
        <button type="button" onClick={forgot} className="text-xs font-medium text-muted underline-offset-2 hover:text-ink hover:underline">
          Forgot password?
        </button>
      </div>
      {resetSent && <p className="mt-2 text-sm text-lagoon" role="status">Check your email for a link to set a new password.</p>}
      {error && <p className="mt-3 text-sm text-rose" role="alert">{error}</p>}
      <button type="submit" disabled={busy} className={cn(btn.pill, "mt-6 w-full")}>
        <PillButtonInner icon={busy ? <LoaderCircle size={18} className="animate-spin" /> : <LogIn size={18} />}>Sign in</PillButtonInner>
      </button>
    </form>
  );
}
