"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, ArrowUpRight, MapPin, Search, Clock3, Building2 } from "lucide-react";
import { askSky } from "./companion";
import { SkyOrb } from "./sky-orb";
import { TiltLink } from "./tilt";
import { CountUp } from "./count-up";
import { cn, flagOf, scoreTone, timeAgo } from "@/lib/format";

export type CardJob = { id: string; title: string; company: string; location: string; country: string; ai_score: number | null;
  found_at: string; salary?: string; ai_salary?: string | null; matched_skills?: string[] };

/** Top of the home page: a generated greeting, what to do next and today's numbers. */
export function WelcomeHero({ name, hello, headline, subtitle, quote, toReview, stats }: {
  name: string; hello: string; headline: string; subtitle: string; quote: string; toReview: number;
  stats: { label: string; value: number; tone: string; href: string }[];
}) {
  return (
    <section className="glass ring-grad relative overflow-hidden rounded-[18px] p-5 md:p-8">
      <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[radial-gradient(circle,rgba(124,58,237,0.35),transparent_65%)] blur-2xl" />
      <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 left-1/3 h-72 w-72 rounded-full bg-[radial-gradient(circle,rgba(34,211,238,0.14),transparent_65%)] blur-2xl" />
      <div className="relative grid gap-7 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] xl:items-center">
        <div>
          <p className="reveal eyebrow !text-[#b9a6ff]">{hello}{name ? `, ${name}` : ""}</p>
          <h1 className="reveal mt-2.5 text-balance font-display text-[1.7rem] leading-[1.05] md:mt-3 md:text-[2.8rem]" style={{ "--d": 1 } as React.CSSProperties}>{headline}</h1>
          <p className="reveal mt-2.5 max-w-xl text-[14px] text-muted md:mt-3 md:text-[16px]" style={{ "--d": 2 } as React.CSSProperties}>{subtitle}</p>
          <div className="reveal mt-5 flex items-center gap-2.5 md:mt-6 md:gap-3" style={{ "--d": 3 } as React.CSSProperties}>
            <Link href="/jobs?status=new&sort=new" className="btn-grad btn-shine group inline-flex min-w-0 items-center gap-2.5 rounded-full py-2 pl-4 pr-2 text-[14px] font-semibold transition-[filter,transform] hover:brightness-110 active:scale-[0.97] md:py-2.5 md:pl-5 md:pr-2.5 md:text-[15px]">
              <span className="truncate">{toReview > 0 ? `Review ${toReview > 999 ? `${(toReview / 1000).toFixed(1)}k` : toReview} new` : "Browse jobs"}</span>
              <span className="grid h-8 w-8 place-items-center rounded-full bg-white/15 transition-transform group-hover:translate-x-0.5"><ArrowRight size={16} /></span>
            </Link>
            <button onClick={() => askSky("What should I focus on today?")}
              className="inline-flex shrink-0 items-center gap-2 rounded-full border border-[var(--stroke-strong)] bg-[var(--glass)] py-1.5 pl-1.5 pr-4 text-sm font-semibold transition-colors hover:bg-[var(--glass-strong)]">
              <SkyOrb size={30} /> Ask Sky
            </button>
          </div>
          <p className="reveal mt-6 hidden max-w-xl border-l-2 border-[rgba(167,139,250,0.5)] pl-3 text-[13px] italic text-muted md:block" style={{ "--d": 4 } as React.CSSProperties}>“{quote}”</p>
        </div>
        <div className="grid grid-cols-2 gap-2.5 md:gap-3">
          {stats.map((s, i) => (
            <TiltLink key={s.label} href={s.href} className="reveal glass group relative block rounded-[18px] p-3.5 hover:border-[rgba(167,139,250,0.3)] md:rounded-[20px] md:p-4" style={{ "--d": 3 + i } as React.CSSProperties}>
              <span className="flex items-center justify-between">
                <span className="h-2 w-2 rounded-full" style={{ background: s.tone, boxShadow: `0 0 12px ${s.tone}` }} />
                <ArrowUpRight size={15} className="text-faint transition-colors group-hover:text-ink" />
              </span>
              <span className="tilt-pop mt-3 block font-display text-[1.8rem] leading-none md:mt-5 md:text-[2.2rem]"><CountUp value={s.value} delay={250 + i * 90} /></span>
              <span className="mt-1.5 block text-[13px] text-muted">{s.label}</span>
            </TiltLink>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Section({ title, sub, href, cta = "See all", children, id, className }: { title: string; sub?: string; href?: string; cta?: string; children: React.ReactNode; id?: string; className?: string }) {
  return (
    <section id={id} className={cn("reveal scroll-mt-24", className)}>
      <div className="mb-3 flex items-end justify-between gap-3 px-0.5">
        <div className="min-w-0">
          <h2 className="font-display text-[18px] leading-tight md:text-[20px]">{title}</h2>
          {sub && <p className="mt-0.5 text-[13px] text-muted">{sub}</p>}
        </div>
        {href && <Link href={href} className="shrink-0 text-[13px] font-medium text-[#b9a6ff] hover:text-white">{cta} →</Link>}
      </div>
      {children}
    </section>
  );
}

/** One compact job: score ring, title, company, place, pay. Fits many on one screen. */
export function JobTile({ job, showSkills }: { job: CardJob; showSkills?: boolean }) {
  const pay = job.salary || job.ai_salary;
  const tone = scoreTone(job.ai_score);
  return (
    <TiltLink max={4} href={`/jobs/${job.id}`} className="glass group relative flex items-center gap-3.5 rounded-[18px] p-3.5 hover:border-[rgba(167,139,250,0.3)]">
      <span className="orb shrink-0" style={{ "--p": job.ai_score ?? 0, "--tone": tone, width: 46, height: 46 } as React.CSSProperties}>
        <span className="text-[13px] font-semibold tabular" style={{ color: tone }}>{job.ai_score ?? "–"}</span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold leading-tight">{job.title}</span>
        <span className="mt-1 flex items-center gap-1.5 truncate text-[13px] text-muted">
          <Building2 size={13} className="shrink-0 text-faint" /><span className="truncate">{job.company || "Company not listed"}</span>
        </span>
        <span className="mt-1 flex items-center gap-x-3 gap-y-0.5 text-[12px] text-faint">
          <span className="flex min-w-0 items-center gap-1 truncate"><MapPin size={12} className="shrink-0" />{flagOf(job.country)} {job.location.split(",")[0] || job.country}</span>
          <span className="flex shrink-0 items-center gap-1" suppressHydrationWarning><Clock3 size={12} />{timeAgo(job.found_at)}</span>
        </span>
        {(pay || (showSkills && (job.matched_skills?.length ?? 0) > 0)) && (
          <span className="mt-2 flex flex-wrap gap-1">
            {pay && <span className="rounded-full border border-[rgba(52,211,153,0.25)] bg-[rgba(52,211,153,0.1)] px-2 py-0.5 text-[11px] font-medium text-good">{pay}</span>}
            {showSkills && job.matched_skills!.slice(0, 2).map((s) => <span key={s} className="rounded-full border border-[var(--stroke)] bg-[var(--glass)] px-2 py-0.5 text-[11px] text-muted">{s}</span>)}
          </span>
        )}
      </span>
      <ArrowUpRight size={17} className="shrink-0 text-faint transition-[color,transform] duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-ink" />
    </TiltLink>
  );
}

export type HubTab = { key: string; label: string; jobs: CardJob[]; href: string; total?: number; skills?: boolean; empty?: string };

/** Every list of jobs on the home page in one panel: switch with the tabs, see them all at once (no sideways scrolling). */
export function JobsHub({ tabs }: { tabs: HubTab[] }) {
  const [cur, setCur] = useState(tabs[0]?.key);
  const tab = tabs.find((t) => t.key === cur) ?? tabs[0];
  if (!tab) return null;
  return (
    <section className="reveal glass rounded-[18px] p-3 md:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1 pb-3 pt-1">
        <div role="tablist" aria-label="Job lists" className="no-scrollbar -mx-1 flex max-w-full gap-1 overflow-x-auto px-1">
          {tabs.map((t) => (
            <button key={t.key} role="tab" aria-selected={t.key === tab.key} onClick={() => setCur(t.key)}
              className={cn("shrink-0 rounded-full px-3.5 py-2 text-[13px] font-medium transition-colors",
                t.key === tab.key ? "bg-[var(--c-yellow)] text-[var(--c-ink)]" : "text-muted hover:bg-[var(--glass)] hover:text-ink")}>
              {t.label}<span className={cn("ml-1.5 tabular", t.key === tab.key ? "opacity-60" : "text-faint")}>{t.total ?? t.jobs.length}</span>
            </button>
          ))}
        </div>
        <Link href={tab.href} className="shrink-0 text-[13px] font-medium text-[#b9a6ff] hover:text-white">See all →</Link>
      </div>
      {tab.jobs.length ? (
        <div key={tab.key} className="page-enter grid gap-2.5 md:grid-cols-2 2xl:grid-cols-3">
          {tab.jobs.map((j, i) => <div key={j.id} className={i >= 6 ? "hidden md:block" : undefined}><JobTile job={j} showSkills={tab.skills} /></div>)}
        </div>
      ) : (
        <p className="px-2 py-10 text-center text-sm text-muted">{tab.empty ?? "Nothing here yet."}</p>
      )}
    </section>
  );
}

export function CompanyList({ items }: { items: { name: string; n: number; best: number }[] }) {
  const max = Math.max(1, ...items.map((i) => i.n));
  return (
    <ul className="space-y-1">
      {items.map((c) => (
        <li key={c.name}>
          <Link href={`/jobs?q=${encodeURIComponent(c.name)}`} className="group flex items-center gap-3 rounded-[12px] px-2 py-2 transition-colors hover:bg-[var(--glass)]">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] border border-[var(--stroke)] bg-[var(--glass)] text-[13px] font-semibold">{c.name.charAt(0).toUpperCase()}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between gap-2 text-[14px]"><span className="truncate font-medium">{c.name}</span><span className="shrink-0 text-xs tabular text-muted">{c.n} · best {c.best}%</span></span>
              <span className="mt-1 block h-1 overflow-hidden rounded-full bg-[var(--track)]"><span className="block h-full rounded-full [background-image:var(--grad)]" style={{ width: `${(c.n / max) * 100}%` }} /></span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Search with one tap on your roles and places. */
export function QuickSearch({ roles, places }: { roles: string[]; places: string[] }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const go = (term: string) => router.push(`/jobs?q=${encodeURIComponent(term)}`);
  return (
    <div>
      <form onSubmit={(e) => { e.preventDefault(); if (q.trim()) go(q.trim()); }} className="relative">
        <Search size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
        <input value={q} onChange={(e) => setQ(e.target.value)} className="field rounded-full py-3 pl-11 pr-28" placeholder="Role, skill, company or city" aria-label="Search jobs" />
        <button className="btn-grad absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full px-5 py-2 text-sm font-semibold">Search</button>
      </form>
      {roles.length > 0 && <Chips label="Your roles" items={roles} onPick={go} />}
      {places.length > 0 && <Chips label="Your places" items={places} onPick={go} icon={<MapPin size={12} />} />}
    </div>
  );
}

function Chips({ label, items, onPick, icon }: { label: string; items: string[]; onPick: (s: string) => void; icon?: React.ReactNode }) {
  return (
    <div className="mt-4">
      <p className="eyebrow mb-2">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {items.map((t) => (
          <button key={t} onClick={() => onPick(t)} className="inline-flex items-center gap-1 rounded-full border border-[var(--stroke)] bg-[var(--glass)] px-3 py-1.5 text-[13px] text-muted transition-colors hover:border-[rgba(167,139,250,0.4)] hover:text-ink">{icon}{t}</button>
        ))}
      </div>
    </div>
  );
}

export function AskButton({ q, children, className }: { q: string; children: React.ReactNode; className?: string }) {
  return <button onClick={() => askSky(q)} className={className}>{children}</button>;
}
