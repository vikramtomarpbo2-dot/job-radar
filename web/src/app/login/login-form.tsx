"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Mail, LoaderCircle, KeyRound } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { btn } from "@/components/ui";
import { cn } from "@/lib/format";

const ERRORS: Record<string, string> = {
  "not-owner": "That email doesn't have access to this Job Finder.",
  "link-expired": "That sign-in link expired or was already used. Request a new code.",
};
const RESEND_AFTER = 60;
const friendly = (m: string) => (/fetch|network/i.test(m) ? "Can't reach the server. Check your connection and try again." : m);

export default function LoginForm({ initialError }: { initialError?: string }) {
  const router = useRouter();
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [error, setError] = useState(initialError ? ERRORS[initialError] ?? "Sign-in failed. Try again." : "");
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    setError(""); setBusy(true);
    const { error } = await createClient().auth.signInWithOtp({ email: email.trim().toLowerCase() });
    setBusy(false);
    if (error) {
      setError(/rate|seconds/i.test(error.message) ? "Too many codes requested. Wait a minute and try again." : friendly(error.message));
      return;
    }
    setStep("code"); setCode(""); setWait(RESEND_AFTER);
    setTimeout(() => codeRef.current?.focus(), 50);
  }

  async function verify(token = code) {
    if (token.length < 6) { setError("Enter the code from the email."); return; }
    setError(""); setBusy(true);
    const supabase = createClient();
    const { error } = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token, type: "email" });
    if (error) {
      setBusy(false);
      setError(/expired|invalid/i.test(error.message) ? "That code is wrong or has expired. Check the latest email or request a new code." : friendly(error.message));
      return;
    }
    const { data: owner } = await supabase.rpc("is_owner");
    if (!owner) {
      await supabase.auth.signOut();
      setBusy(false); setStep("email");
      setError(ERRORS["not-owner"]);
      return;
    }
    router.replace("/");
    router.refresh();
  }

  if (step === "code") {
    return (
      <form onSubmit={(e) => { e.preventDefault(); verify(); }} className="mt-7">
        <p className="text-muted">
          We sent a sign-in code to <span className="text-ink">{email}</span>. It can take a minute; check spam too.
        </p>
        <label htmlFor="code" className="mt-5 block text-sm text-muted">Sign-in code</label>
        <div className="relative mt-2">
          <KeyRound size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
          <input
            ref={codeRef} id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 10);
              if (pasted.length >= 6) { e.preventDefault(); setCode(pasted); verify(pasted); }
            }}
            placeholder="••••••"
            className="field py-3.5 pl-12 font-display text-2xl tabular tracking-[0.45em]"
            aria-describedby={error ? "login-error" : undefined}
          />
        </div>
        {error && <p id="login-error" className="mt-3 text-sm text-rose" role="alert">{error}</p>}
        <button type="submit" disabled={busy || code.length < 6} className={cn(btn.base, btn.primary, "mt-5 w-full py-3")}>
          {busy && <LoaderCircle size={16} className="animate-spin" />} Sign in
        </button>
        <div className="mt-4 flex items-center justify-between text-sm">
          <button type="button" onClick={() => { setStep("email"); setError(""); }} className="text-muted hover:text-ink">
            Change email
          </button>
          <button type="button" onClick={() => sendCode()} disabled={wait > 0 || busy} className="text-lagoon disabled:text-faint">
            {wait > 0 ? `Resend code in ${wait}s` : "Resend code"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={sendCode} className="mt-7">
      <p className="text-muted">Enter your email and we&apos;ll send you a 6-digit sign-in code.</p>
      <label htmlFor="email" className="mt-5 block text-sm text-muted">Email</label>
      <div className="relative mt-2">
        <Mail size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
        <input
          id="email" type="email" required autoComplete="email" value={email}
          onChange={(e) => setEmail(e.target.value)} placeholder="you@gmail.com" className="field py-3 pl-12"
        />
      </div>
      {error && <p className="mt-3 text-sm text-rose" role="alert">{error}</p>}
      <button type="submit" disabled={busy} className={cn(btn.base, btn.primary, "mt-5 w-full py-3")}>
        {busy && <LoaderCircle size={16} className="animate-spin" />} Send code
      </button>
    </form>
  );
}
