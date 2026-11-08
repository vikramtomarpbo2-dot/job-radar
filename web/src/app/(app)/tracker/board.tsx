"use client";
import Link from "next/link";
import { useState } from "react";
import { Clock, CalendarClock } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { PIPELINE, type JobStatus } from "@/lib/types";
import { ScoreOrb } from "@/components/ui";
import { cn, dateTime, flagOf, timeAgo } from "@/lib/format";

export type BoardJob = {
  id: string; title: string; company: string; location: string; country: string; ai_score: number | null;
  status: JobStatus; status_updated_at: string | null; applied_at: string | null; emails: string[]; interview_at: string | null;
};

const FOLLOW_UP_DAYS = 7;

export function Board({ initial, now }: { initial: BoardJob[]; now: number }) {
  const [jobs, setJobs] = useState(initial);
  const [over, setOver] = useState<JobStatus | null>(null);

  async function move(id: string, status: JobStatus) {
    const prev = jobs;
    setJobs((js) => js.map((j) => (j.id === id ? { ...j, status, status_updated_at: new Date().toISOString() } : j)));
    const { error } = await createClient().from("jobs").update({ status }).eq("id", id);
    if (error) setJobs(prev);
  }

  return (
    <div className="-mx-3 flex snap-x gap-4 overflow-x-auto scroll-thin px-3 pb-4 md:mx-0 md:px-0 xl:grid xl:grid-cols-5 xl:overflow-visible">
      {PIPELINE.map(({ status, label }) => {
        const col = jobs.filter((j) => j.status === status);
        return (
          <section key={status} aria-label={label}
            onDragOver={(e) => { e.preventDefault(); setOver(status); }}
            onDragLeave={() => setOver((o) => (o === status ? null : o))}
            onDrop={(e) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData("text/plain"); if (id) move(id, status); }}
            className={cn("glass flex min-h-[60vh] w-[82vw] shrink-0 snap-start flex-col rounded-[26px] p-3 transition-colors sm:w-[300px] xl:w-auto xl:min-w-0",
              over === status && "ring-2 ring-[var(--lagoon)]")}>
            <header className="mb-3 flex items-center justify-between px-2 pt-1">
              <h2 className="font-display text-[24px] leading-none">{label}</h2>
              <span className="rounded-full bg-[var(--glass-strong)] px-2.5 py-0.5 text-xs tabular text-muted">{col.length}</span>
            </header>
            <ul className="flex flex-1 flex-col gap-2">
              {col.map((j) => <Card key={j.id} job={j} onMove={move} now={now} />)}
              {col.length === 0 && <li className="rounded-2xl border border-dashed border-stroke px-3 py-6 text-center text-sm text-faint">Drop a job here</li>}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function Card({ job, onMove, now }: { job: BoardJob; onMove: (id: string, s: JobStatus) => void; now: number }) {
  const since = job.status_updated_at ? (now - new Date(job.status_updated_at).getTime()) / 86400000 : 0;
  const followUp = job.status === "applied" && since >= FOLLOW_UP_DAYS;
  return (
    <li draggable onDragStart={(e) => e.dataTransfer.setData("text/plain", job.id)}
      className="glass-flat hover-lift cursor-grab rounded-2xl p-3 active:cursor-grabbing">
      <div className="flex gap-3">
        <ScoreOrb score={job.ai_score} size={40} />
        <Link href={`/jobs/${job.id}`} className="min-w-0 flex-1">
          <p className="line-clamp-2 text-sm font-medium leading-snug">{job.title}</p>
          <p className="mt-0.5 truncate text-xs text-muted">{job.company}{job.country ? ` ${flagOf(job.country)}` : ""}</p>
        </Link>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        {followUp ? (
          <Link href={`/jobs/${job.id}?tab=followup`} className="flex items-center gap-1 text-xs text-amber hover:underline"><Clock size={12} /> Follow up now</Link>
        ) : job.interview_at && job.status === "interview" ? (
          <Link href={`/jobs/${job.id}/interview`} className="flex items-center gap-1 text-xs text-lagoon hover:underline"><CalendarClock size={12} /> {dateTime(job.interview_at)}</Link>
        ) : (
          <span className="flex items-center gap-1 text-xs text-faint"><Clock size={12} /> {timeAgo(job.status_updated_at)}</span>
        )}
        <label className="sr-only" htmlFor={`mv-${job.id}`}>Move to</label>
        <select id={`mv-${job.id}`} value={job.status} onChange={(e) => onMove(job.id, e.target.value as JobStatus)}
          className="rounded-full border border-stroke bg-transparent px-2 py-1 text-xs text-muted">
          {PIPELINE.map((p) => <option key={p.status} value={p.status}>{p.label}</option>)}
          <option value="new">Back to review</option>
        </select>
      </div>
    </li>
  );
}
