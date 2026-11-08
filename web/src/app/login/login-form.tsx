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
