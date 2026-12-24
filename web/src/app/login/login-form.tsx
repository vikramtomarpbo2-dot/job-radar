"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Mail, LoaderCircle, LockKeyhole, LogIn } from "lucide-react";
import { createClient } from "@/lib/db/client";
import { btn, PillButtonInner } from "@/components/ui";
import { Mascot, type Mood } from "@/components/mascot";
import { cn } from "@/lib/format";

const ERRORS: Record<string, string> = {
  "not-owner": "That email doesn't have access to Seeker’s Rest.",
  "link-expired": "That link expired. Tap “Forgot password?” to get a new one.",
};

/** What Sky says while you fill the form. */
function line(focus: string, show: boolean, busy: boolean, error: string, emailOk: boolean) {
  if (busy) return "Checking with the server…";
  if (error) return "Hmm, that didn't work. Try once more?";
  if (focus === "password") return show ? "I promise I'm only peeking a little." : "I'm not looking, I promise!";
  if (focus === "email") return emailOk ? "Looks good! Now your password." : "Type the email you use for the app.";
  return "Hi, I'm Sky, your AI job agent. Sign in and I'll show you today's best matches.";
}

/** Types a line out letter by letter. */
function Typed({ text }: { text: string }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const stepBy = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? text.length : 1;
    const id = setInterval(() => setN((x) => { if (x >= text.length) { clearInterval(id); return x; } return x + stepBy; }), 18);
    return () => clearInterval(id);
  }, [text]);
  return <>{text.slice(0, n)}<span className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] animate-pulse bg-current opacity-60" /></>;
}

export default function LoginForm({ initialError }: { initialError?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState("");
  const [shake, setShake] = useState(0);
  const [error, setError] = useState(initialError ? ERRORS[initialError] ?? "Sign-in failed. Try again." : "");
  const [resetSent, setResetSent] = useState(false);

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const mood: Mood = busy ? "thinking" : error ? "curious" : focus === "email" && emailOk ? "excited" : "happy";

  function fail(msg: string) { setBusy(false); setError(msg); setShake((n) => n + 1); }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setBusy(true);
    const backend = createClient();
    const { error } = await backend.auth.signIn.email({ email: email.trim().toLowerCase(), password });
    if (error) {
      fail(
        error.code === "INVALID_EMAIL_OR_PASSWORD" ? "Email or password is incorrect."
          : error.status === 0 ? "Can't reach the server. Check your connection and try again."
          : error.message ?? "Sign-in failed. Try again.",
      );
      return;
    }
    const check = await fetch("/api/auth/check", { cache: "no-store" }).then((r) => r.json()).catch(() => ({ owner: false }));
    if (!check.owner) {
      await backend.auth.signOut();
      fail(ERRORS["not-owner"]);
      return;
    }
    router.replace("/");
    router.refresh();
  }

  async function forgot() {
    setError("");
    const addr = email.trim().toLowerCase();
    if (!addr) { fail("Type your email first, then tap “Forgot password?”."); return; }
    const { error } = await createClient().auth.requestPasswordReset({ email: addr, redirectTo: `${window.location.origin}/reset-password` });
    if (error) { fail(error.message ?? "Couldn't send the email. Try again in a minute."); return; }
    setResetSent(true);
  }

  return (
    <div data-keepout data-tilt="6" className="w-full max-w-[440px]">
      <form key={shake} onSubmit={submit}
        className={cn("glass-strong glow-border relative w-full rounded-[32px] p-5 pt-4 md:p-7 md:pt-5", shake > 0 && "[animation:shake_420ms_cubic-bezier(.36,.07,.19,.97)]")}>
        {/* Sky: watches you type, covers her eyes for the password */}
        <div className="flex items-end gap-3">
          <Mascot size={108} mood={mood} shy={focus === "password"} peek={show} welcome className="-mb-1 -ml-1 shrink-0" />
          <p className="bubble-surface relative mb-4 min-h-[3.4em] flex-1 rounded-[20px] rounded-bl-[6px] px-3.5 py-2.5 text-[13.5px] font-semibold leading-snug" aria-live="polite">
            <Typed key={line(focus, show, busy, error, emailOk)} text={line(focus, show, busy, error, emailOk)} />
          </p>
        </div>

        <label htmlFor="email" className="mt-4 block text-sm font-bold">Email</label>
        <div className="relative mt-2">
          <Mail size={18} className={cn("pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 transition-colors", focus === "email" ? "text-lagoon" : "text-faint")} />
          <input id="email" type="email" required autoComplete="email" value={email}
            onFocus={() => setFocus("email")} onBlur={() => setFocus("")}
            onChange={(e) => setEmail(e.target.value)} placeholder="you@gmail.com" className="field py-3.5 pl-12" />
          <span className={cn("absolute right-3 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full bg-[var(--good)] text-[11px] font-black text-white transition-[scale,opacity] duration-300",
            emailOk ? "scale-100 opacity-100" : "scale-0 opacity-0")}>✓</span>
        </div>

        <label htmlFor="password" className="mt-4 block text-sm font-bold">Password</label>
        <div className="relative mt-2">
          <LockKeyhole size={18} className={cn("pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 transition-colors", focus === "password" ? "text-lagoon" : "text-faint")} />
          <input id="password" type={show ? "text" : "password"} required autoComplete="current-password" value={password}
            onFocus={() => setFocus("password")} onBlur={() => setFocus("")}
            onChange={(e) => setPassword(e.target.value)} className="field py-3.5 pl-12" />
        </div>

        <div className="mt-3 flex items-center justify-between gap-3">
          <button type="button" role="switch" aria-checked={show} onClick={() => setShow((s) => !s)} className="flex items-center gap-2.5 text-[13px] font-semibold text-muted">
            <span className="switch" aria-checked={show}><i /></span>
            Show password
          </button>
          <button type="button" onClick={forgot} className="text-xs font-semibold text-muted underline-offset-2 hover:text-ink hover:underline">
            Forgot password?
          </button>
        </div>
        {resetSent && <p className="mt-3 text-sm text-lagoon" role="status">Check your email for a link to set a new password.</p>}
        {error && <p className="mt-3 text-sm font-semibold text-rose" role="alert">{error}</p>}
        <button type="submit" disabled={busy} className={cn(btn.pill, "mt-6 w-full justify-center")}>
          <PillButtonInner icon={busy ? <LoaderCircle size={18} className="animate-spin" /> : <LogIn size={18} />}>{busy ? "Signing in…" : "Sign in"}</PillButtonInner>
        </button>
      </form>
    </div>
  );
}
