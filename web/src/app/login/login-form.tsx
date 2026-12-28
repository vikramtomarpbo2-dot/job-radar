"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleUserRound, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail } from "lucide-react";
import { createClient } from "@/lib/db/client";
import { JumpButton, type JumpPhase } from "@/components/jump-button";
import { btn } from "@/components/ui";
import { cn } from "@/lib/format";

const OFFLINE = "Can't reach the server. Check your connection and try again.";
const TOO_LATE = "That took too long. Tap “Continue with Google” again.";
/** The ?error= of this page: this app's own reasons first, then what comes back from Google and the backend. */
const ERRORS: Record<string, string> = {
  "not-owner": "That account doesn't have access to Seeker’s Rest.",
  "busy": "Couldn't check your access just now. Try again in a minute.",
  "link-expired": "That link expired. Tap “Forgot password?” to get a new one.",
  "client_user_mismatch": "That account doesn't have access to Seeker’s Rest.", // Google's own refusal: the client is for one account
  "access_denied": "Google sign-in was cancelled.",
  "account_not_linked": "That Google account can't be used here. Sign in with your password.",
  "invalid_code": "Google refused the sign-in. Try again, or use your password.",
  "state_mismatch": TOO_LATE, "state_not_found": TOO_LATE, "please_restart_the_process": TOO_LATE,
};
const reason = (code: string) => (Object.hasOwn(ERRORS, code) ? ERRORS[code] : "Sign-in failed. Try again.");

export default function LoginForm({ initialError, fromGoogle = false }: { initialError?: string; fromGoogle?: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [phase, setPhase] = useState<JumpPhase>("idle");
  const [google, setGoogle] = useState<"" | "opening" | "returning">(fromGoogle ? "returning" : "");
  const [notice, setNotice] = useState(initialError ? reason(initialError) : ""); // about Google or the last visit: on top, in sight on a small phone
  const [error, setError] = useState(""); // about the password: above its button
  const [resetSent, setResetSent] = useState(false);

  useEffect(() => {
    if (fromGoogle) {
      // the client finishes the sign-in with the answer in the address and then opens the home page (or this page with the
      // reason); what is left for here is an answer that led nowhere, such as a page opened again later
      createClient().auth.getSession().then(({ data }) => {
        if (!data.session) { setGoogle(""); setNotice(TOO_LATE); }
      });
    } else if (initialError === "not-owner") {
      void createClient().auth.signOut(); // whoever is signed in here has no access: don't keep them signed in
    }
    const shownAgain = (e: PageTransitionEvent) => { if (e.persisted) setGoogle(""); }; // the browser's Back from Google's page
    window.addEventListener("pageshow", shownAgain);
    return () => window.removeEventListener("pageshow", shownAgain);
  }, [fromGoogle, initialError]);

  function fail(message: string) {
    setError(message);
    setPhase("err");
    setTimeout(() => setPhase("idle"), 450);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setNotice(""); setError(""); setPhase("busy");
    const backend = createClient();
    const { error } = await backend.auth.signIn.email({ email: email.trim().toLowerCase(), password });
    if (error) {
      fail(error.code === "INVALID_EMAIL_OR_PASSWORD" ? "Email or password is incorrect."
        : error.status === 0 ? OFFLINE
        : error.message ?? "Sign-in failed. Try again.");
      return;
    }
    const check = await fetch("/api/auth/check", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
    if (check?.owner === false) { // no answer is not a no: the home page checks again
      await backend.auth.signOut();
      fail(reason("not-owner"));
      return;
    }
    setPhase("ok");
    setTimeout(() => { router.replace("/"); router.refresh(); }, 650);
  }

  async function withGoogle() {
    setNotice(""); setError(""); setGoogle("opening");
    const { data, error } = await createClient().auth.signIn.social({ provider: "google", callbackURL: `${window.location.origin}/` });
    if (data?.url) { window.location.assign(data.url); return; }
    setGoogle("");
    setNotice(error?.status === 0 ? OFFLINE : error?.code === "PROVIDER_NOT_FOUND" ? "Google sign-in isn't switched on yet. Use your password." : "Couldn't open Google. Try again.");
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
      {notice && <p className="mt-3 text-sm text-rose" role="alert">{notice}</p>}

      <button type="button" onClick={withGoogle} disabled={Boolean(google) || phase === "busy" || phase === "ok"} aria-live="polite"
        className={cn(btn.base, btn.ghost, "mt-5 h-[50px] w-full text-[15px]", google && "disabled:opacity-100")}>
        {google ? <LoaderCircle size={18} className="animate-spin" /> : <CircleUserRound size={18} />}
        {google === "opening" ? "Opening Google…" : google === "returning" ? "Signing you in…" : "Continue with Google"}
      </button>
      <p className="mt-4 flex items-center gap-3 text-xs text-faint before:h-px before:flex-1 before:bg-[var(--stroke-strong)] after:h-px after:flex-1 after:bg-[var(--stroke-strong)]">or use your password</p>

      <label htmlFor="email" className="mt-4 block text-[13px] font-medium text-muted">Email</label>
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
      <JumpButton phase={phase} label="Sign in" busyLabel="Signing in…" okLabel="Welcome back" disabled={Boolean(google)} className="mt-6" />
    </form>
  );
}
