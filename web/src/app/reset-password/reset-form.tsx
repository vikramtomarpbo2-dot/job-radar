"use client";
import { useState } from "react";
import Link from "next/link";
import { LoaderCircle, LockKeyhole, LogIn, Save } from "lucide-react";
import { createClient } from "@/lib/db/client";
import { btn, PillButtonInner } from "@/components/ui";
import { cn } from "@/lib/format";

export function ResetForm({ token, linkError }: { token: string; linkError: boolean }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState(linkError ? "This link is missing or expired. On the sign-in page, type your email and tap “Forgot password?” again." : "");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (pw.length < 12) return setError("Use at least 12 characters.");
    if (pw !== pw2) return setError("The two passwords don't match.");
    setBusy(true);
    const { error } = await createClient().auth.resetPassword({ token, newPassword: pw });
    setBusy(false);
    if (error) { setError(/token|expired|invalid/i.test(error.message ?? "") ? "This link expired. Ask for a new one from the sign-in page." : error.message ?? "Couldn't save it. Try again."); return; }
    setDone(true);
  }

  if (done) {
    return (
      <div className="glass-strong ring-grad mt-6 rounded-[18px] p-6">
        <p className="font-medium text-good">Password saved. You can sign in now.</p>
        <Link href="/login" className={cn(btn.pill, "mt-4 w-full")}><PillButtonInner icon={<LogIn size={18} />}>Sign in</PillButtonInner></Link>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="glass-strong ring-grad mt-6 space-y-3 rounded-[18px] p-6">
      <div className="relative">
        <LockKeyhole size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
        <input type="password" autoComplete="new-password" className="field py-3 pl-12" placeholder="New password" aria-label="New password"
          value={pw} onChange={(e) => setPw(e.target.value)} disabled={!token} />
      </div>
      <input type="password" autoComplete="new-password" className="field py-3" placeholder="Repeat new password" aria-label="Repeat new password"
        value={pw2} onChange={(e) => setPw2(e.target.value)} disabled={!token} />
      {error && <p className="text-sm text-rose" role="alert">{error}</p>}
      <button type="submit" disabled={busy || !token} className={cn(btn.pill, "w-full")}>
        <PillButtonInner icon={busy ? <LoaderCircle size={18} className="animate-spin" /> : <Save size={18} />}>Save password</PillButtonInner>
      </button>
      <p className="text-center text-sm"><Link href="/login" className="text-muted underline-offset-2 hover:underline">Back to sign in</Link></p>
    </form>
  );
}
