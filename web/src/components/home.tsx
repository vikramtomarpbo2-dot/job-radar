"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, MapPin, Search, Sparkles, RefreshCw, ArrowUpRight } from "lucide-react";
import { Mascot, type Mood } from "./mascot";
import { askSky } from "./companion";
import { cn, flagOf, timeAgo } from "@/lib/format";
import { MOTIVATION } from "@/lib/greetings";

const REACTIONS = ["Hehe, that tickles!", "Let's find something amazing today!", "I've ranked today's jobs for you.",
  "Psst… your top match looks really good.", "Ready when you are!", "You've got this! 💪"];

/** Section 1: personal greeting, the big mascot and the main call to action. */
export function WelcomeHero({ name, hello, headline, subtitle, motivation, stats }: {
  name: string; hello: string; headline: string; subtitle: string; motivation: string; stats: { label: string; value: string | number }[];
}) {
  const router = useRouter();
  const [say, setSay] = useState(motivation);
  const [mood, setMood] = useState<Mood>("happy");
  const [leaving, setLeaving] = useState(false);
  function go() {
    setLeaving(true); setMood("excited");
    setTimeout(() => router.push("/jobs?view=cards&status=new"), 420);
  }
  return (
    <section className="relative overflow-hidden rounded-[36px] bg-[linear-gradient(160deg,#ffffff_0%,#eaf4ff_55%,#ffeaf3_100%)] px-5 pb-8 pt-6 shadow-[var(--shadow)] md:px-10 md:py-10 [:root[data-theme=dark]_&]:bg-[linear-gradient(160deg,#172644,#131f38)]">
      <div className="grid items-center gap-4 md:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <div className="order-2 text-center md:order-1 md:text-left">
          <p className="reveal font-display text-[2.1rem] leading-tight text-[var(--accent-text)] md:text-[2.6rem]" style={{ "--d": 1 } as React.CSSProperties}>
            {hello}{name ? `, ${name}` : ""}! 👋
          </p>
          <h1 className="reveal mt-2 font-display text-[2rem] leading-[1.05] md:text-[3rem]" style={{ "--d": 2 } as React.CSSProperties}>{headline}</h1>
          <p className="reveal mt-3 text-[16px] text-muted md:text-[17px]" style={{ "--d": 3 } as React.CSSProperties}>{subtitle}</p>
          <div className="reveal mt-6 flex flex-col items-center gap-3 sm:flex-row md:items-start" style={{ "--d": 4 } as React.CSSProperties}>
            <button onClick={go}
              className={cn("btn-grad group inline-flex items-center gap-3 rounded-full py-2 pl-2 pr-6 text-[16px] font-extrabold transition-[transform,filter] duration-300 hover:brightness-105 active:scale-95",
                leaving && "scale-95 brightness-110")}>
              <span className="grid h-11 w-11 place-items-center rounded-full bg-white/25 transition-transform duration-300 group-hover:rotate-[-15deg]"><Search size={20} /></span>
              Let&apos;s find your dream job
              <ArrowRight size={18} className="transition-transform duration-300 group-hover:translate-x-1" />
            </button>
            <button onClick={() => askSky("What should I focus on today?")} className="rounded-full px-4 py-3 text-sm font-bold text-lagoon hover:bg-white/60">
              <Sparkles size={15} className="mr-1.5 inline" />Ask Sky
            </button>
          </div>
          <div className="reveal mt-6 flex flex-wrap justify-center gap-2 md:justify-start" style={{ "--d": 5 } as React.CSSProperties}>
            {stats.map((s) => (
              <span key={s.label} className="rounded-full bg-white/70 px-3.5 py-1.5 text-sm shadow-sm [:root[data-theme=dark]_&]:bg-white/10">
                <b className="tabular">{s.value}</b> <span className="text-muted">{s.label}</span>
              </span>
            ))}
          </div>
        </div>
        <div className="order-1 flex flex-col items-center md:order-2">
          <button onClick={() => { setSay(REACTIONS[Math.floor(Math.random() * REACTIONS.length)]); setMood("love"); setTimeout(() => setMood("happy"), 1600); }}
            className="pop-in relative mb-2 max-w-[300px] rounded-[22px] rounded-bl-md bg-white px-4 py-2.5 text-left text-[14px] font-semibold shadow-[var(--shadow)] [:root[data-theme=dark]_&]:bg-[var(--glass)]">
            {say}
          </button>
          <Mascot size={220} mood={mood} welcome className="h-auto w-[180px] md:w-[250px]" onClick={() => setSay(REACTIONS[Math.floor(Math.random() * REACTIONS.length)])} />
        </div>
      </div>
    </section>
  );
}

export function Section({ title, sub, href, cta = "See all", children, id }: { title: string; sub?: string; href?: string; cta?: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className="reveal scroll-mt-24">
      <div className="mb-3 flex items-end justify-between gap-3 px-1">
        <div>
          <h2 className="font-display text-[22px] leading-tight md:text-[24px]">{title}</h2>
          {sub && <p className="text-sm text-muted">{sub}</p>}
        </div>
        {href && <Link href={href} className="shrink-0 text-sm font-bold text-lagoon hover:underline">{cta} →</Link>}
      </div>
      {children}
    </section>
  );
}

export function Rail({ children }: { children: React.ReactNode }) {
  return <div className="no-scrollbar -mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto scroll-px-4 px-4 pb-3 md:-mx-1 md:px-1">{children}</div>;
}

export type CardJob = { id: string; title: string; company: string; location: string; country: string; ai_score: number | null;
  found_at: string; salary?: string; ai_salary?: string | null; matched_skills?: string[] };
const TONES = ["tile-violet", "tile-yellow", "tile-mint", "tile-pink", "tile-orange"];

/** Big, bold job card (rails and the card deck). */
export function JobCard({ job, i = 0, showSkills, wide }: { job: CardJob; i?: number; showSkills?: boolean; wide?: boolean }) {
  const pay = job.salary || job.ai_salary;
  return (
    <Link href={`/jobs/${job.id}`} className={cn("tile sticker flex shrink-0 snap-start flex-col rounded-[30px] p-5", TONES[i % TONES.length], wide ? "w-full" : "w-[78vw] max-w-[300px]")}>
      <div className="flex items-start justify-between gap-3">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-[var(--c-ink)] font-display text-lg text-white">{(job.company || job.title).charAt(0).toUpperCase()}</span>
        {job.ai_score != null && <span className="rounded-full bg-white/80 px-3 py-1 text-sm font-extrabold tabular">{job.ai_score}%</span>}
      </div>
      <p className="muted-ink mt-5 truncate text-sm font-semibold">{job.company || "Company not listed"}</p>
      <p className="mt-1 line-clamp-2 min-h-[2.4em] font-display text-[22px] leading-[1.1]">{job.title}</p>
      <p className="muted-ink mt-2 flex items-center gap-1 truncate text-sm"><MapPin size={13} />{flagOf(job.country)} {job.location.split(",")[0] || job.country}</p>
      {showSkills && (job.matched_skills?.length ?? 0) > 0 && (
        <div className="mt-3 flex flex-wrap gap-1">
          {job.matched_skills!.slice(0, 3).map((s) => <span key={s} className="rounded-full bg-white/70 px-2 py-0.5 text-[11px] font-bold">{s}</span>)}
        </div>
      )}
      <div className="mt-auto flex items-end justify-between gap-2 pt-5">
        <span className="min-w-0">
          <span className="block truncate text-sm font-bold">{pay || timeAgo(job.found_at)}</span>
          {pay && <span className="muted-ink text-xs" suppressHydrationWarning>{timeAgo(job.found_at)}</span>}
        </span>
        <span className="shrink-0 rounded-full bg-[var(--c-ink)] px-4 py-2 text-sm font-bold text-white">See details</span>
      </div>
    </Link>
  );
}

export function CompanyCard({ name, n, best, i }: { name: string; n: number; best: number; i: number }) {
  return (
    <Link href={`/jobs?q=${encodeURIComponent(name)}`} className="glass hover-lift flex w-[220px] shrink-0 snap-start flex-col rounded-[28px] p-4">
      <span className={cn("tile grid h-12 w-12 place-items-center rounded-full font-display text-lg", TONES[i % TONES.length])}>{name.charAt(0).toUpperCase()}</span>
      <p className="mt-3 line-clamp-2 font-display text-[17px] leading-tight">{name}</p>
      <p className="mt-1 text-sm text-muted">{n} open role{n === 1 ? "" : "s"} for you</p>
      <p className="mt-auto flex items-center justify-between pt-3 text-xs font-bold text-lagoon">Best match {best}% <ArrowUpRight size={14} /></p>
    </Link>
  );
}

/** Section 6: search with one tap on your roles and places. */
export function QuickSearch({ roles, places }: { roles: string[]; places: string[] }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const go = (term: string) => router.push(`/jobs?q=${encodeURIComponent(term)}`);
  return (
    <div className="glass rounded-[30px] p-5">
      <form onSubmit={(e) => { e.preventDefault(); if (q.trim()) go(q.trim()); }} className="relative">
        <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
        <input value={q} onChange={(e) => setQ(e.target.value)} className="field rounded-full py-3.5 pl-11 pr-28" placeholder="Role, skill, company or city" aria-label="Search jobs" />
        <button className="btn-grad absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full px-5 py-2.5 text-sm font-bold">Search</button>
      </form>
      {roles.length > 0 && <Chips label="Your roles" items={roles} onPick={go} />}
      {places.length > 0 && <Chips label="Your places" items={places} onPick={go} icon={<MapPin size={12} />} />}
    </div>
  );
}

function Chips({ label, items, onPick, icon }: { label: string; items: string[]; onPick: (s: string) => void; icon?: React.ReactNode }) {
  return (
    <div className="mt-4">
      <p className="mb-2 text-xs font-bold uppercase tracking-wider text-faint">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {items.map((t) => (
          <button key={t} onClick={() => onPick(t)} className="chip-pop inline-flex items-center gap-1 rounded-full bg-[var(--glass)] px-3.5 py-2 text-sm font-semibold hover:bg-[var(--glass-strong)]">{icon}{t}</button>
        ))}
      </div>
    </div>
  );
}

/** Section 14: daily motivation; tap for another. */
export function Motivation({ initial }: { initial: string }) {
  const [i, setI] = useState(() => Math.max(0, MOTIVATION.indexOf(initial)));
  const [mood, setMood] = useState<Mood>("happy");
  return (
    <div className="relative overflow-hidden rounded-[32px] bg-[linear-gradient(135deg,#e3f1ff,#f1e9ff_55%,#ffe8f2)] p-6 text-[var(--c-ink)] shadow-[var(--shadow)] md:p-8">
      <div className="flex flex-col items-center gap-5 md:flex-row">
        <Mascot size={120} mood={mood} className="shrink-0" onClick={() => setMood("love")} />
        <div className="min-w-0 flex-1 text-center md:text-left">
          <p className="text-xs font-extrabold uppercase tracking-wider opacity-60">Today&apos;s career boost</p>
          <p key={i} className="pop-in mt-2 font-display text-[22px] leading-snug md:text-[26px]">“{MOTIVATION[i % MOTIVATION.length]}”</p>
          <button onClick={() => { setI((x) => x + 1); setMood("excited"); setTimeout(() => setMood("happy"), 900); }}
            className="mt-4 inline-flex items-center gap-2 rounded-full bg-white/80 px-4 py-2 text-sm font-bold hover:bg-white">
            <RefreshCw size={14} /> Another one
          </button>
        </div>
      </div>
    </div>
  );
}

export function AskButton({ q, children, className }: { q: string; children: React.ReactNode; className?: string }) {
  return <button onClick={() => askSky(q)} className={className}>{children}</button>;
}
