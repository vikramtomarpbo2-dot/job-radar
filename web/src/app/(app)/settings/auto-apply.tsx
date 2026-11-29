"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { LoaderCircle, Send, Search, CircleCheck, TriangleAlert } from "lucide-react";
import { Panel, PanelTitle, btn } from "@/components/ui";
import { cn } from "@/lib/format";

export type Waiting = { job_id: string; to_email: string; state: "draft" | "approved"; title: string; company: string };
export type Finder = { found: number; checked: number; recent: { company: string; email: string; position: string | null }[] };

/** Settings panel: apply to strong matches already in the app, see what's waiting to send, and the email finder's results. */
export function AutoApply({ mode, eligible, used, cap, minScore, waiting, finder, aiReady }: {
  mode: "approve" | "auto_score" | "full_auto"; eligible: number; used: number; cap: number; minScore: number; waiting: Waiting[]; finder: Finder; aiReady: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(Math.min(eligible, Math.max(0, cap - used)));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const auto = mode === "full_auto";
  const room = Math.max(0, cap - used);

  async function run() {
    setBusy(true); setMsg(null);
    let total = 0;
    for (let round = 0; round < 10; round++) {
      const res = await fetch("/api/apply/backfill", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setMsg({ ok: false, text: data.error ?? "Something went wrong." }); break; }
      total += data.queued ?? 0;
      setLeft(data.remaining ?? 0);
      if (data.done) {
        if (data.capped) setMsg({ ok: true, text: `Daily limit of ${cap} reached. The rest go out tomorrow.` });
        break;
      }
    }
    if (total) setMsg((m) => m ?? { ok: true, text: auto
      ? `${total} application${total === 1 ? "" : "s"} queued. They go out from your Gmail with the next hourly scan.`
      : `${total} email${total === 1 ? "" : "s"} drafted. Review them below, then press Send on each.` });
    setBusy(false);
    router.refresh();
  }

  return (
    <Panel className="p-5 md:p-6">
      <PanelTitle emoji="🚀">Auto-apply</PanelTitle>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className={cn("rounded-full border-2 px-2.5 py-0.5 font-bold",
              auto ? "border-[var(--c-ink)] bg-[var(--c-mint)] text-[var(--c-ink)]" : "border-[var(--stroke-strong)] text-muted")}>
              {auto ? "Sending automatically" : mode === "auto_score" ? "Asks you on Telegram" : "You send each one"}
            </span>
            <span className="text-muted">{used} of {cap} used today</span>
          </div>
          <p className="mt-3 text-[15px]">
            <span className="font-display text-[28px] leading-none">{eligible}</span>{" "}
            strong match{eligible === 1 ? "" : "es"} already in the app {eligible === 1 ? "has" : "have"} a recruiter email and no application yet.
          </p>
          {eligible > 0 && (
            <button onClick={run} disabled={busy || !aiReady || room === 0} className={cn(btn.base, btn.primary, "mt-4")}>
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={16} />}
              {busy ? `Drafting… ${left} left` : room === 0 ? "Daily limit reached" : auto
                ? `Apply to ${Math.min(eligible, room)} now` : `Draft ${Math.min(eligible, room)} email${Math.min(eligible, room) === 1 ? "" : "s"}`}
            </button>
          )}
          {msg && <p className={cn("mt-3 flex items-start gap-2 text-sm", msg.ok ? "text-good" : "text-rose")}>
            {msg.ok ? <CircleCheck size={16} className="mt-0.5 shrink-0" /> : <TriangleAlert size={16} className="mt-0.5 shrink-0" />}{msg.text}</p>}
          <p className="mt-3 text-xs text-faint">
            Scans also do this by themselves when auto-apply is on, up to the daily limit. Rules: {minScore}%+ match, posted in the
            last 3 weeks, nationals-only roles skipped, one email per company per 30 days. Change the mode and limits above.
          </p>

          <div className="mt-5">
            <p className="mb-2 flex items-center gap-2 text-sm font-semibold"><Search size={15} /> Email finder</p>
            {finder.checked === 0 ? (
              <p className="text-sm text-muted">
                Not set up yet. Create a free key at hunter.io, then add it as <span className="font-semibold text-ink">HUNTER_API_KEY</span> in
                your GitHub repository&apos;s Actions secrets. Each scan then looks up a recruiter email for your best matches that don&apos;t list one.
              </p>
            ) : (
              <>
                <p className="text-sm text-muted">Found {finder.found} recruiter email{finder.found === 1 ? "" : "s"} from {finder.checked} compan{finder.checked === 1 ? "y" : "ies"} checked.</p>
                {finder.recent.length > 0 && (
                  <ul className="mt-2 space-y-1 text-sm">
                    {finder.recent.map((c) => (
                      <li key={c.company} className="truncate"><span className="font-semibold">{c.company}</span> <span className="text-muted">→ {c.email}{c.position ? ` (${c.position})` : ""}</span></li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>

        <div>
          <p className="mb-2 text-sm font-semibold">Waiting to send ({waiting.length})</p>
          {waiting.length === 0 ? (
            <p className="rounded-2xl border-2 border-dashed border-[var(--stroke-strong)] px-4 py-6 text-center text-sm text-faint">Nothing waiting. 🎉</p>
          ) : (
            <ul className="space-y-2">
              {waiting.map((w) => (
                <li key={w.job_id}>
                  <Link href={`/jobs/${w.job_id}?tab=email`} className="glass-flat hover-lift flex items-center gap-3 rounded-2xl px-3 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{w.title}{w.company && `, ${w.company}`}</span>
                      <span className="block truncate text-xs text-muted">To {w.to_email}</span>
                    </span>
                    <span className={cn("shrink-0 rounded-full border-[1.5px] px-2 py-0.5 text-[11px] font-bold",
                      w.state === "approved" ? "border-[var(--c-ink)] bg-[var(--c-sky)] text-[var(--c-ink)]" : "border-[var(--c-ink)] bg-[var(--c-yellow)] text-[var(--c-ink)]")}>
                      {w.state === "approved" ? "Sends next scan" : "Review"}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Panel>
  );
}
