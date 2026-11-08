"use client";
import { useState } from "react";
import { Mail, LoaderCircle, CircleCheck } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { btn } from "@/components/ui";
import { cn } from "@/lib/format";

const ERRORS: Record<string, string> = {
  "not-owner": "That email doesn't have access to this Job Finder.",
  "link-expired": "That sign-in link expired or was already used. Request a new one.",
};

export default function LoginForm({ initialError }: { initialError?: string }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState(initialError ? ERRORS[initialError] ?? "Sign-in failed. Try again." : "");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setState("sending");
    const supabase = createClient();
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
    });
    if (error) {
      setState("idle");
      setError(error.message.includes("rate") ? "Too many links requested. Wait a few minutes and try again." : error.message);
      return;
    }
    setState("sent");
  }

  if (state === "sent") {
    return (
      <div className="glass mt-8 rounded-3xl p-6">
        <CircleCheck className="text-lagoon" size={28} />
        <p className="mt-3 font-display text-lg font-semibold">Check your inbox</p>
        <p className="mt-1 text-sm text-muted">
          We sent a sign-in link to <span className="text-ink">{email}</span>. Open it in this browser.
        </p>
        <button className={cn(btn.base, btn.quiet, "mt-4 px-0")} onClick={() => setState("idle")}>
          Use a different email
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="glass mt-8 rounded-3xl p-6">
      <label htmlFor="email" className="text-sm text-muted">Email</label>
      <div className="relative mt-2">
        <Mail size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
        <input
          id="email" type="email" required autoComplete="email" value={email}
          onChange={(e) => setEmail(e.target.value)} placeholder="you@gmail.com" className="field pl-10"
        />
      </div>
      {error && <p className="mt-3 text-sm text-rose" role="alert">{error}</p>}
      <button type="submit" disabled={state === "sending"} className={cn(btn.base, btn.primary, "mt-5 w-full py-3")}>
        {state === "sending" && <LoaderCircle size={16} className="animate-spin" />}
        Send sign-in link
      </button>
    </form>
  );
}
