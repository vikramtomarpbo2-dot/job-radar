"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Mail, LoaderCircle, LockKeyhole, Eye, EyeOff, LogIn } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { btn, PillButtonInner } from "@/components/ui";
import { cn } from "@/lib/format";

const ERRORS: Record<string, string> = {
  "not-owner": "That email doesn't have access to this Job Finder.",
  "link-expired": "That sign-in link expired. Sign in with your password instead.",
};

export default function LoginForm({ initialError }: { initialError?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError ? ERRORS[initialError] ?? "Sign-in failed. Try again." : "");
  const [google, setGoogle] = useState(false);

  async function withGoogle() {
    setError(""); setGoogle(true);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/settings`, {
        headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY! },
      });
      const settings = await res.json();
      if (settings?.external && !settings.external.google) {
        setGoogle(false);
        setError("Google sign-in isn't switched on yet. In Supabase, open Authentication → Sign In / Providers → Google, turn it on and add the Client ID and secret.");
        return;
      }
    } catch {
      // if the check fails, try the sign-in anyway
    }
    const { error } = await createClient().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback`, queryParams: { prompt: "select_account" } },
    });
    if (error) {
      setGoogle(false);
      setError(/not enabled|provider/i.test(error.message) ? "Google sign-in isn't switched on yet in Supabase." : error.message);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setBusy(true);
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    if (error) {
      setBusy(false);
      setError(
        /invalid/i.test(error.message) ? "Email or password is incorrect."
          : /fetch|network/i.test(error.message) ? "Can't reach the server. Check your connection and try again."
          : error.message,
      );
      return;
    }
    const { data: owner } = await supabase.rpc("is_owner");
    if (!owner) {
      await supabase.auth.signOut();
      setBusy(false);
      setError(ERRORS["not-owner"]);
      return;
    }
    router.replace("/");
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="glass-strong max-w-[440px] rounded-[24px] p-5 md:p-6">
      <button type="button" onClick={withGoogle} disabled={google}
        className="flex w-full items-center justify-center gap-3 rounded-[14px] bg-[#fbfaf5] px-4 py-3 text-[15px] font-medium text-[#1f1f1f] shadow-[0_10px_26px_-14px_rgba(30,42,36,0.6)] transition-transform hover:-translate-y-0.5 disabled:opacity-70">
        {google ? <LoaderCircle size={18} className="animate-spin" /> : <GoogleG />}
        Continue with Google
      </button>
      <div className="my-5 flex items-center gap-3 text-xs text-faint">
        <span className="h-px flex-1 bg-[var(--stroke-strong)]" /> or use your password <span className="h-px flex-1 bg-[var(--stroke-strong)]" />
      </div>
      <label htmlFor="email" className="block text-sm text-muted">Email</label>
      <div className="relative mt-2">
        <Mail size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
        <input id="email" type="email" required autoComplete="email" value={email}
          onChange={(e) => setEmail(e.target.value)} placeholder="you@gmail.com" className="field py-3 pl-12" />
      </div>

      <label htmlFor="password" className="mt-4 block text-sm text-muted">Password</label>
      <div className="relative mt-2">
        <LockKeyhole size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
        <input id="password" type={show ? "text" : "password"} required autoComplete="current-password" value={password}
          onChange={(e) => setPassword(e.target.value)} className="field py-3 pl-12 pr-12" />
        <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"}
          className="absolute right-2 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-faint hover:text-ink">
          {show ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>

      {error && <p className="mt-3 text-sm text-rose" role="alert">{error}</p>}
      <button type="submit" disabled={busy} className={cn(btn.pill, "mt-6")}>
        <PillButtonInner icon={busy ? <LoaderCircle size={18} className="animate-spin" /> : <LogIn size={18} />}>Sign in</PillButtonInner>
      </button>
    </form>
  );
}

function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}
