"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Bookmark, BookmarkCheck, EyeOff, ArrowUpRight, MapPin, Building2, Mail, ShieldAlert } from "lucide-react";
import { createClient } from "@/lib/db/client";
import type { JobListItem, JobStatus } from "@/lib/types";
import { STATUS_LABEL } from "@/lib/types";
import { ScoreOrb, Chip } from "@/components/ui";
import { cn, flagOf, timeAgo } from "@/lib/format";
import { safeUrl } from "@/lib/safe";

export function JobRow({ job }: { job: JobListItem }) {
  const router = useRouter();
  const [status, setStatus] = useState<JobStatus>(job.status);
  const [gone, setGone] = useState(false);

  async function update(next: JobStatus) {
    const prev = status;
    setStatus(next);
    if (next === "hidden") setGone(true);
    const { error } = await createClient().from("jobs").update({ status: next }).eq("id", job.id);
    if (error) { setStatus(prev); setGone(false); return; }
    router.refresh();
  }

  if (gone) return null;
  const saved = status === "saved";

  return (
    <li className="glass hover-lift group flex items-center gap-3 rounded-[16px] p-3 pr-2 sm:gap-4 md:px-4">
      <ScoreOrb score={job.ai_score} size={46} />
      <Link href={`/jobs/${job.id}`} className="min-w-0 flex-1">
        <p className="line-clamp-2 text-[15px] font-semibold leading-tight sm:truncate md:text-[16px]">{job.title}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
          {job.company && <span className="flex items-center gap-1.5"><Building2 size={14} />{job.company}</span>}
          {job.location && <span className="flex items-center gap-1.5"><MapPin size={14} />{flagOf(job.country)} {job.location}</span>}
          <span className="text-xs text-faint" suppressHydrationWarning>{job.source} · {timeAgo(job.found_at)}</span>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1.5 empty:hidden">
          {status !== "new" && <Chip tone="violet">{STATUS_LABEL[status]}</Chip>}
          {job.emails?.length > 0 && <Chip tone="lagoon"><Mail size={12} />Recruiter email</Chip>}
          {job.nationality_restricted && <Chip tone="rose"><ShieldAlert size={12} />Nationals only</Chip>}
          {job.flags?.some((f) => f.includes("scam")) && <Chip tone="rose">Possible scam</Chip>}
          {job.salary ? <Chip>{job.salary}</Chip> : job.ai_salary ? <Chip><span title="AI estimate">{job.ai_salary}</span><span className="text-faint">est.</span></Chip> : null}
        </div>
      </Link>
      <div className="flex shrink-0 items-center gap-1">
        <IconBtn label={saved ? "Unsave" : "Save"} onClick={() => update(saved ? "new" : "saved")} active={saved}>
          {saved ? <BookmarkCheck size={18} /> : <Bookmark size={18} />}
        </IconBtn>
        <IconBtn label="Hide" onClick={() => update("hidden")} className="hidden sm:inline-flex"><EyeOff size={18} /></IconBtn>
        {safeUrl(job.url) && (
          <a href={safeUrl(job.url)} target="_blank" rel="noreferrer" aria-label="Open job posting"
            className="hidden h-9 w-9 items-center justify-center rounded-full bg-[var(--c-yellow)] text-[var(--c-ink)] transition-transform duration-200 hover:rotate-45 sm:inline-flex">
            <ArrowUpRight size={18} />
          </a>
        )}
      </div>
    </li>
  );
}

function IconBtn({ children, label, onClick, active, className }: {
  children: React.ReactNode; label: string; onClick: () => void; active?: boolean; className?: string;
}) {
  return (
    <button onClick={onClick} aria-label={label} title={label}
      className={cn(className ?? "inline-flex", "h-9 w-9 items-center justify-center rounded-full border transition-colors duration-150",
        active ? "border-transparent bg-[rgba(139,92,246,0.25)] text-[var(--tint-2)]" : "border-[var(--stroke)] bg-[var(--glass)] text-muted hover:border-[var(--stroke-strong)] hover:text-ink")}>
      {children}
    </button>
  );
}
