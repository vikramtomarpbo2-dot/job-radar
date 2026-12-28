"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { X, Bookmark, ArrowUpRight, MapPin, Building2, Undo2 } from "lucide-react";
import { createClient } from "@/lib/db/client";
import type { JobListItem, JobStatus } from "@/lib/types";
import { SkyOrb } from "@/components/sky-orb";
import { cn, flagOf, scoreTone, timeAgo } from "@/lib/format";

const TONES = ["tile-violet", "tile-mint", "tile-pink", "tile-orange", "tile-yellow"];

/** One job at a time, stacked like cards: swipe or drag right to save, left to hide; tap for details. */
export function Deck({ jobs }: { jobs: JobListItem[] }) {
  const [i, setI] = useState(0);
  const [dx, setDx] = useState(0);
  const [fly, setFly] = useState<0 | 1 | -1>(0);
  const [history, setHistory] = useState<{ id: string; prev: JobStatus }[]>([]);
  const start = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const left = jobs.length - i;

  async function decide(dir: 1 | -1) {
    const job = jobs[i];
    if (!job || fly) return;
    setFly(dir);
    try { navigator.vibrate?.(15); } catch {}
    setHistory((h) => [...h, { id: job.id, prev: job.status }]);
    setTimeout(() => { setI((n) => n + 1); setFly(0); setDx(0); }, 260);
    await createClient().from("jobs").update({ status: dir === 1 ? "saved" : "hidden" }).eq("id", job.id);
  }
  async function undo() {
    const last = history.at(-1);
    if (!last) return;
    setHistory((h) => h.slice(0, -1));
    setI((n) => Math.max(0, n - 1));
    await createClient().from("jobs").update({ status: last.prev }).eq("id", last.id);
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === "ArrowRight") decide(1);
      if (e.key === "ArrowLeft") decide(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (left <= 0) {
    return (
      <div className="glass flex flex-col items-center rounded-[22px] px-6 py-12 text-center">
        <SkyOrb size={96} />
        <p className="mt-4 font-display text-[26px]">All caught up!</p>
        <p className="mt-1 max-w-sm text-muted">You&apos;ve gone through every job here. New ones arrive with the next scan.</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {history.length > 0 && <button onClick={undo} className="rounded-full bg-[var(--glass)] px-4 py-2.5 text-sm font-bold"><Undo2 size={15} className="mr-1 inline" />Undo last</button>}
          <Link href="/tracker" className="btn-grad rounded-full px-5 py-2.5 text-sm font-bold">See saved jobs</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md select-none">
      <div className="relative h-[460px] [--panel:var(--surface)]">
        {jobs.slice(i, i + 3).reverse().map((job, k, arr) => {
          const depth = arr.length - 1 - k; // 0 = top card
          const top = depth === 0;
          const x = top ? (fly ? fly * 520 : dx) : 0;
          return (
            <div key={job.id}
              className={cn("tile absolute inset-x-0 top-0 flex h-[420px] flex-col rounded-[22px] p-6 shadow-[var(--shadow)]", TONES[(i + depth) % TONES.length],
                top ? "cursor-grab touch-pan-y active:cursor-grabbing" : "pointer-events-none")}
              style={{
                transform: `translate(${x}px, ${depth * 18}px) rotate(${top ? x / 22 : 0}deg) scale(${1 - depth * 0.05})`,
                transition: dragging && top && !fly ? "none" : "transform 280ms cubic-bezier(.2,.8,.2,1)",
                zIndex: 10 - depth, opacity: depth > 1 ? 0.6 : 1,
              }}
              onPointerDown={top ? (e) => { start.current = e.clientX; setDragging(true); (e.target as HTMLElement).setPointerCapture?.(e.pointerId); } : undefined}
              onPointerMove={top ? (e) => { if (start.current !== null) setDx(e.clientX - start.current); } : undefined}
              onPointerUp={top ? () => { const d = dx; start.current = null; setDragging(false); if (d > 110) decide(1); else if (d < -110) decide(-1); else setDx(0); } : undefined}
              onPointerCancel={top ? () => { start.current = null; setDragging(false); setDx(0); } : undefined}>
              {top && dx !== 0 && (
                <span className={cn("absolute top-6 rounded-full px-4 py-1.5 text-sm font-extrabold uppercase tracking-wider",
                  dx > 0 ? "left-6 bg-[#1f9a66] text-white" : "right-6 bg-[#e0537f] text-white")} style={{ opacity: Math.min(1, Math.abs(dx) / 110) }}>
                  {dx > 0 ? "Save" : "Hide"}
                </span>
              )}
              <div className="flex items-start justify-between gap-3">
                <span className="grid h-14 w-14 place-items-center rounded-full bg-[var(--c-ink)] font-display text-xl text-[var(--c-yellow)]">{(job.company || job.title).charAt(0).toUpperCase()}</span>
                {job.ai_score != null && <span className="rounded-full border border-[var(--stroke-strong)] bg-[var(--score-chip)] px-3.5 py-1.5 font-display text-lg tabular" style={{ color: scoreTone(job.ai_score) }}>{job.ai_score}%</span>}
              </div>
              <p className="muted-ink mt-6 flex items-center gap-1.5 text-sm font-semibold"><Building2 size={14} />{job.company || "Company not listed"}</p>
              <p className="mt-2 line-clamp-3 font-display text-[30px] leading-[1.05]">{job.title}</p>
              <p className="muted-ink mt-3 flex items-center gap-1.5 text-sm"><MapPin size={14} />{flagOf(job.country)} {job.location || job.country}</p>
              {job.ai_summary && <p className="muted-ink mt-3 line-clamp-3 text-[14px] leading-relaxed">{job.ai_summary}</p>}
              <div className="mt-auto flex items-end justify-between gap-3">
                <span>
                  <span className="block font-display text-[20px]">{job.salary || job.ai_salary || "Pay not listed"}</span>
                  <span className="muted-ink text-xs" suppressHydrationWarning>{job.source} · {timeAgo(job.found_at)}</span>
                </span>
                <Link href={`/jobs/${job.id}`} onPointerDown={(e) => e.stopPropagation()} className="rounded-full bg-[var(--c-ink)] px-5 py-3 text-sm font-bold text-[var(--c-yellow)]">See details</Link>
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex items-center justify-center gap-4">
        <button onClick={undo} disabled={!history.length} aria-label="Undo" className="grid h-12 w-12 place-items-center rounded-full bg-[var(--surface)] text-muted shadow-[var(--shadow)] disabled:opacity-40"><Undo2 size={18} /></button>
        <button onClick={() => decide(-1)} aria-label="Hide" className="grid h-16 w-16 place-items-center rounded-full bg-[var(--surface)] text-rose shadow-[var(--shadow)] transition-transform active:scale-90"><X size={28} /></button>
        <button onClick={() => decide(1)} aria-label="Save" className="btn-grad grid h-16 w-16 place-items-center rounded-full transition-transform active:scale-90"><Bookmark size={26} /></button>
        <Link href={`/jobs/${jobs[i].id}`} aria-label="Open details" className="grid h-12 w-12 place-items-center rounded-full bg-[var(--surface)] text-muted shadow-[var(--shadow)]"><ArrowUpRight size={18} /></Link>
      </div>
      <p className="mt-3 text-center text-xs text-muted">{left} left · swipe right to save, left to hide · arrow keys work too</p>
    </div>
  );
}
