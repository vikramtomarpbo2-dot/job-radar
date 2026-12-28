"use client";
import Link from "next/link";
import { useState } from "react";
import { Clock, CalendarClock, Bookmark, Send, MessagesSquare, Trophy, CircleSlash } from "lucide-react";
import { createClient } from "@/lib/db/client";
import { PIPELINE, type JobStatus } from "@/lib/types";
import { ScoreOrb, btn } from "@/components/ui";
import { BOARD_COLUMNS, PER_PAGE } from "./columns";
import { cn, dateTime, flagOf, num, timeAgo } from "@/lib/format";

export type BoardJob = {
  id: string; title: string; company: string; location: string; country: string; ai_score: number | null;
  status: JobStatus; status_updated_at: string | null; applied_at: string | null; emails: string[]; interview_at: string | null;
};

const FOLLOW_UP_DAYS = 7;
const COLUMN: Record<string, { icon: React.ReactNode; tile: string }> = {
  saved: { icon: <Bookmark size={16} />, tile: "tile-yellow" },
  applied: { icon: <Send size={16} />, tile: "tile-violet" },
  interview: { icon: <MessagesSquare size={16} />, tile: "tile-mint" },
  offer: { icon: <Trophy size={16} />, tile: "tile-violet" },
  rejected: { icon: <CircleSlash size={16} />, tile: "tile-dark" },
};

export function Board({ initial, counts, now }: { initial: BoardJob[]; counts: Record<string, number>; now: number }) {
  const [jobs, setJobs] = useState(initial);
  const [total, setTotal] = useState(counts);
  const [over, setOver] = useState<JobStatus | null>(null);
  const [busy, setBusy] = useState<JobStatus | null>(null);
  const [error, setError] = useState("");

  async function move(id: string, status: JobStatus) {
    const from = jobs.find((j) => j.id === id)?.status;
    if (!from || from === status) return;
    const prev = jobs, before = total;
    setError("");
    setJobs((js) => js.map((j) => (j.id === id ? { ...j, status, status_updated_at: new Date().toISOString() } : j)));
    setTotal((t) => ({ ...t, [from]: (t[from] ?? 1) - 1, [status]: (t[status] ?? 0) + 1 }));
    const { error } = await createClient().from("jobs").update({ status }).eq("id", id);
    if (error) { setJobs(prev); setTotal(before); setError("Couldn't move that job. Try again."); }
  }

  async function more(status: JobStatus) {
    setBusy(status); setError("");
    const have = jobs.filter((j) => j.status === status).length;
    const { data, error } = await createClient().from("jobs").select(BOARD_COLUMNS).eq("status", status)
      .order("status_updated_at", { ascending: false, nullsFirst: false }).order("id").range(have, have + PER_PAGE - 1);
    setBusy(null);
    if (error) return setError("Couldn't load more. Try again.");
    setJobs((js) => { const seen = new Set(js.map((j) => j.id)); return [...js, ...((data ?? []) as unknown as BoardJob[]).filter((j) => !seen.has(j.id))]; });
  }

  return (
    <>
    {error && <p role="alert" className="text-sm text-rose">{error}</p>}
    <div className="-mx-3 flex snap-x gap-4 overflow-x-auto scroll-thin px-3 pb-4 md:mx-0 md:px-0 xl:grid xl:grid-cols-5 xl:overflow-visible">
      {PIPELINE.map(({ status, label }) => {
        const col = jobs.filter((j) => j.status === status);
        const look = COLUMN[status];
        return (
          <section key={status} aria-label={label}
            onDragOver={(e) => { e.preventDefault(); setOver(status); }}
            onDragLeave={() => setOver((o) => (o === status ? null : o))}
            onDrop={(e) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData("text/plain"); if (id) move(id, status); }}
            className={cn("flex min-h-[60vh] w-[82vw] shrink-0 snap-start flex-col rounded-[22px] p-2.5 transition-colors duration-200 sm:w-[300px] xl:w-auto xl:min-w-0",
              over === status ? "bg-[var(--glass-strong)]" : "bg-[var(--surface)]")}>
            <header className={cn("tile mb-3 flex items-center justify-between rounded-full py-1.5 pl-1.5 pr-2", look.tile)}>
              <h2 className="flex items-center gap-2 font-display text-[16px] leading-none">
                <span className={cn("grid h-8 w-8 place-items-center rounded-full", status === "rejected" ? "bg-[var(--glass-strong)]" : "bg-[var(--c-ink)] text-[var(--c-yellow)]")}>{look.icon}</span>{label}
              </h2>
              <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold tabular", status === "rejected" ? "bg-[var(--glass-strong)]" : "bg-[var(--c-ink)] text-[var(--c-yellow)]")}>{num(total[status] ?? col.length)}</span>
            </header>
            <ul className="flex flex-1 flex-col gap-2">
              {col.map((j) => <Card key={j.id} job={j} onMove={move} now={now} />)}
              {col.length === 0 && <li className="rounded-[20px] border border-dashed border-[var(--stroke-strong)] px-3 py-8 text-center text-sm text-faint">{EMPTY[status]}</li>}
            </ul>
            {(total[status] ?? 0) > col.length && (
              <button onClick={() => more(status)} disabled={busy === status} className={cn(btn.base, btn.soft, "mt-2 w-full py-2 text-sm")}>
                {busy === status ? "Loading…" : `Show more (${num((total[status] ?? 0) - col.length)})`}
              </button>
            )}
          </section>
        );
      })}
    </div>
    </>
  );
}

const EMPTY: Record<string, string> = { saved: "Jobs you save", applied: "Jobs you applied to", interview: "Interviews you get", offer: "Offers you get", rejected: "Jobs that said no" };

function Card({ job, onMove, now }: { job: BoardJob; onMove: (id: string, s: JobStatus) => void; now: number }) {
  const since = job.status_updated_at ? (now - new Date(job.status_updated_at).getTime()) / 86400000 : 0;
  const followUp = job.status === "applied" && since >= FOLLOW_UP_DAYS;
  const moved = job.status_updated_at ?? job.applied_at;
  return (
    <li draggable onDragStart={(e) => e.dataTransfer.setData("text/plain", job.id)}
      className="glass-flat hover-lift cursor-grab rounded-[20px] p-3 active:cursor-grabbing">
      <Link href={`/jobs/${job.id}`} className="block">
        <span className="flex items-center gap-2.5">
          <ScoreOrb score={job.ai_score} size={34} />
          <span className="line-clamp-2 min-w-0 flex-1 text-xs leading-snug text-muted">{job.company || "Company not listed"}{job.country ? ` ${flagOf(job.country)}` : ""}</span>
        </span>
        <span className="mt-2 line-clamp-3 block text-sm font-bold leading-snug">{job.title}</span>
      </Link>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 [&>a]:whitespace-nowrap [&>span]:whitespace-nowrap">
        {followUp ? (
          <Link href={`/jobs/${job.id}?tab=followup`} className="flex items-center gap-1 rounded-full bg-[var(--c-yellow)] px-2 py-0.5 text-xs font-semibold text-[var(--c-ink)]"><Clock size={12} /> Follow up now</Link>
        ) : job.interview_at && job.status === "interview" ? (
          <Link href={`/jobs/${job.id}/interview`} className="flex items-center gap-1 text-xs text-lagoon hover:underline"><CalendarClock size={12} /> {dateTime(job.interview_at)}</Link>
        ) : moved ? (
          <span className="flex items-center gap-1 text-xs text-faint" suppressHydrationWarning><Clock size={12} /> {timeAgo(moved)}</span>
        ) : null}
        <label className="sr-only" htmlFor={`mv-${job.id}`}>Move to</label>
        <select id={`mv-${job.id}`} value={job.status} onChange={(e) => onMove(job.id, e.target.value as JobStatus)}
          className="ml-auto max-w-full rounded-full bg-[var(--glass-strong)] px-2.5 py-1 text-xs font-medium text-muted">
          {PIPELINE.map((p) => <option key={p.status} value={p.status}>{p.label}</option>)}
          <option value="new">Back to review</option>
        </select>
      </div>
    </li>
  );
}
