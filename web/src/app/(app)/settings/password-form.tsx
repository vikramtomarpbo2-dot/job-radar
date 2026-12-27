"use client";
import { useState } from "react";
import { LoaderCircle, CircleCheck } from "lucide-react";
import { createClient } from "@/lib/db/client";
import { Panel, PanelTitle, btn } from "@/components/ui";
import { cn } from "@/lib/format";

export function PasswordForm() {
  const [cur, setCur] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [err, setErr] = useState("");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (pw.length < 12) return setErr("Use at least 12 characters.");
    if (pw !== pw2) return setErr("The two passwords don't match.");
    setState("busy");
    const { error } = await createClient().auth.changePassword({ currentPassword: cur, newPassword: pw, revokeOtherSessions: true });
    if (error) { setState("idle"); setErr(error.code === "INVALID_PASSWORD" || /current|incorrect|invalid/i.test(error.message ?? "") ? "Your current password is wrong." : error.message ?? "Couldn't change it."); return; }
    setCur(""); setPw(""); setPw2(""); setState("done");
    setTimeout(() => setState("idle"), 2500);
  }

  return (
    <Panel className="p-5 md:p-6">
      <form onSubmit={save}>
        <PanelTitle>Sign-in password</PanelTitle>
        <div className="space-y-3">
          <input type="password" autoComplete="current-password" className="field" placeholder="Current password"
            value={cur} onChange={(e) => setCur(e.target.value)} aria-label="Current password" />
          <input type="password" autoComplete="new-password" className="field" placeholder="New password"
            value={pw} onChange={(e) => setPw(e.target.value)} aria-label="New password" />
          <input type="password" autoComplete="new-password" className="field" placeholder="Repeat new password"
            value={pw2} onChange={(e) => setPw2(e.target.value)} aria-label="Repeat new password" />
        </div>
        {err && <p className="mt-3 text-sm text-rose" role="alert">{err}</p>}
        <div className="mt-4 flex items-center gap-3">
          <button type="submit" disabled={state === "busy" || !pw || !cur} className={cn(btn.base, btn.ghost)}>
            {state === "busy" && <LoaderCircle size={16} className="animate-spin" />} Change password
          </button>
          {state === "done" && <span className="flex items-center gap-1.5 text-sm text-lagoon"><CircleCheck size={16} /> Password changed, other devices signed out</span>}
        </div>
      </form>
    </Panel>
  );
}
