import Link from "next/link";
import { TriangleAlert, Clock, Inbox, Mic, Radar, Bookmark, Send, MessagesSquare, Trophy, CalendarClock, Bot, FileCheck2, Check, X, Sparkles, Eye } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import type { Profile, Stats } from "@/lib/types";
import { Panel, PanelTitle, Empty, IconDot, btn } from "@/components/ui";
import { StepCards } from "@/components/step-cards";
import { WelcomeHero, Section, Rail, JobCard, CompanyCard, QuickSearch, Motivation, AskButton, type CardJob } from "@/components/home";
import { cn, dateTime, flagOf, scoreTone, shortDate, timeAgo } from "@/lib/format";
import { welcome } from "@/lib/greetings";
import { resumeHealth } from "@/lib/resume";
import { omanDayStart } from "@/lib/autoapply";

export const metadata = { title: "Home" };
const CARD = "id,title,company,location,country,ai_score,found_at,salary,ai_salary,matched_skills";

export default async function Home() {
  const supabase = await createClient();
  // eslint-disable-next-line react-hooks/purity -- server component, rendered per request
  const now = Date.now();
  const since60 = new Date(now - 60 * 86400e3).toISOString();
  const [{ data: stats }, { data: prof }, { data: picks }, { data: fitPool }, { data: recent }, { data: strong }, { data: upcoming },
    { data: viewed }, { data: saved }, { data: st }, { data: waiting }, { count: sentWeek }, { count: usedToday }, { data: demandRows }] = await Promise.all([
    supabase.rpc("dashboard_stats"),
    supabase.from("profile").select("*").eq("id", 1).maybeSingle(),
    supabase.from("jobs").select(CARD).in("status", ["new", "saved"]).eq("nationality_restricted", false)
      .order("ai_score", { ascending: false, nullsFirst: false }).limit(10),
    supabase.from("jobs").select(CARD).in("status", ["new", "saved"]).gte("ai_score", 55).eq("nationality_restricted", false)
      .order("found_at", { ascending: false }).limit(80),
    supabase.from("jobs").select(CARD).neq("status", "hidden").order("found_at", { ascending: false }).limit(10),
    supabase.from("jobs").select("company,ai_score").gte("ai_score", 70).neq("status", "hidden").neq("company", "").limit(600),
    supabase.from("jobs").select("id,title,company,interview_at,interview_note")
      .gte("interview_at", new Date(now - 2 * 3600e3).toISOString()).order("interview_at").limit(4),
    supabase.from("jobs").select(CARD).not("viewed_at", "is", null).order("viewed_at", { ascending: false }).limit(10),
    supabase.from("jobs").select(CARD).eq("status", "saved").order("status_updated_at", { ascending: false, nullsFirst: false }).limit(10),
    supabase.from("settings").select("apply_mode,config").eq("id", 1).maybeSingle(),
    supabase.from("outbox").select("job_id,state").in("state", ["draft", "approved"]).limit(50),
    supabase.from("outbox").select("job_id", { count: "exact", head: true }).eq("state", "sent").gte("sent_at", new Date(now - 7 * 86400e3).toISOString()),
    supabase.from("outbox").select("job_id", { count: "exact", head: true }).neq("mode", "manual").gte("created_at", omanDayStart(now)),
    supabase.from("jobs").select("matched_skills,missing_skills").gte("ai_score", 60).gte("found_at", since60).limit(400),
  ]);
  const s = stats as Stats | null;
  const profile = prof as Profile | null;
  const firstName = (profile?.full_name ?? "").split(" ")[0];
  // eslint-disable-next-line react-hooks/purity -- a fresh greeting on every visit
  const w = welcome(Math.floor(Math.random() * 1000));

  if (!s || s.total === 0) {
    return (
      <div className="space-y-6">
        <WelcomeHero name={firstName} hello={w.hello} headline={w.headline} subtitle={w.subtitle} motivation={w.motivation} stats={[]} />
        <Empty title="No jobs yet" icon={<Radar size={24} />}>Scans run every hour, with the full scan at 8:00 Oman time. Set what and where to search in Settings.</Empty>
      </div>
    );
  }

  const cfg = (st?.config ?? {}) as { search?: { roles?: string[]; skills?: string[]; locations?: { country: string; city: string }[] }; apply?: { min_score?: number; daily_cap?: number; rule?: string; min_monthly_inr?: number } };
  const mySkills = new Set((profile?.skills ?? []).map((x) => x.toLowerCase()));
  const fit = ((fitPool ?? []) as CardJob[])
    .map((j) => ({ j, n: (j.matched_skills ?? []).filter((x) => mySkills.has(x.toLowerCase())).length + (j.matched_skills?.length ?? 0) / 10 }))
    .sort((a, b) => b.n - a.n || (b.j.ai_score ?? 0) - (a.j.ai_score ?? 0)).slice(0, 10).map((x) => x.j);
  const coMap = new Map<string, { n: number; best: number }>();
  for (const r of strong ?? []) {
    const c = coMap.get(r.company) ?? { n: 0, best: 0 };
    coMap.set(r.company, { n: c.n + 1, best: Math.max(c.best, r.ai_score ?? 0) });
  }
  const companies = [...coMap.entries()].sort((a, b) => b[1].n - a[1].n || b[1].best - a[1].best).slice(0, 10);
  const demandMap = new Map<string, number>();
  const gapMap = new Map<string, number>();
  for (const r of demandRows ?? []) {
    for (const x of [...(r.matched_skills ?? []), ...(r.missing_skills ?? [])]) demandMap.set(x, (demandMap.get(x) ?? 0) + 1);
    for (const x of r.missing_skills ?? []) gapMap.set(x, (gapMap.get(x) ?? 0) + 1);
  }
  const demand = [...demandMap.entries()].sort((a, b) => b[1] - a[1]).map(([skill, n]) => ({ skill, n }));
  const gaps = [...gapMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const health = resumeHealth(profile, demand);
  const mode = (st?.apply_mode as string) ?? "approve";
  const cap = cfg.apply?.daily_cap ?? 5;
  const drafts = (waiting ?? []).filter((x) => x.state === "draft").length;
  const queued = (waiting ?? []).filter((x) => x.state === "approved").length;
  const roles = [...(cfg.search?.roles ?? []), ...(cfg.search?.skills ?? [])].slice(0, 10);
  const places = (cfg.search?.locations ?? []).map((l) => l.city || l.country).slice(0, 10);
  const funnel = [s.total, (s.status.saved ?? 0) + (s.status.applied ?? 0) + (s.status.interview ?? 0) + (s.status.offer ?? 0),
    (s.status.applied ?? 0) + (s.status.interview ?? 0) + (s.status.offer ?? 0), (s.status.interview ?? 0) + (s.status.offer ?? 0), s.status.offer ?? 0];

  return (
    <div className="space-y-10">
      {/* 1. welcome */}
      <WelcomeHero name={firstName} hello={w.hello} headline={w.headline} subtitle={w.subtitle}
        motivation={s.new_today ? `I found ${s.new_today} new job${s.new_today === 1 ? "" : "s"} for you today. ${s.strong} look like strong matches!` : "No new jobs yet today, but I'm keeping watch. Tap me!"}
        stats={[{ label: "new today", value: s.new_today ?? 0 }, { label: "strong matches", value: s.strong }, { label: "to review", value: s.status.new ?? 0 }]} />

      {/* 2. AI picks */}
      <Section title="Picked for you by AI" sub="Your highest-scoring open roles" href="/jobs?sort=score">
        <Rail>{((picks ?? []) as CardJob[]).map((j, i) => <JobCard key={j.id} job={j} i={i} />)}</Rail>
      </Section>

      {/* 3. profile fit */}
      {fit.length > 0 && (
        <Section title="Jobs matching your profile" sub="Most overlap with the skills on your profile" href="/jobs?min=55">
          <Rail>{fit.map((j, i) => <JobCard key={j.id} job={j} i={i + 2} showSkills />)}</Rail>
        </Section>
      )}

      {/* 4. recent */}
      <Section title="Freshly posted" sub="The latest finds from every source" href="/jobs?sort=new">
        <Rail>{((recent ?? []) as CardJob[]).map((j, i) => <JobCard key={j.id} job={j} i={i + 1} />)}</Rail>
      </Section>

      {/* 5. companies */}
      {companies.length > 0 && (
        <Section title="Companies hiring for you" sub="Where your strong matches are">
          <Rail>{companies.map(([name, v], i) => <CompanyCard key={name} name={name} n={v.n} best={v.best} i={i} />)}</Rail>
        </Section>
      )}

      {/* 6. quick search */}
      <Section title="Quick search" sub="Tap a role or place, or type anything">
        <QuickSearch roles={roles} places={places} />
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* 7. auto-apply agent */}
        <Section title="Auto-apply agent" href="/settings" cta="Settings">
          <Panel className="p-5">
            <div className="flex items-center gap-4">
              <IconDot lime className="h-14 w-14"><Bot size={24} /></IconDot>
              <div className="min-w-0 flex-1">
                <p className="font-display text-[18px]">{mode === "full_auto" ? "Sending automatically" : mode === "auto_score" ? "Drafting, you approve on Telegram" : "You send each one"}</p>
                <p className="text-sm text-muted">{cfg.apply?.rule === "fresher_pay"
                  ? `Every fresher job paying ₹${Math.round((cfg.apply?.min_monthly_inr ?? 35000) / 1000)}k+/month with a recruiter email, up to ${cap} a day`
                  : `Matches of ${cfg.apply?.min_score ?? 80}%+ with a recruiter email, up to ${cap} a day`}</p>
              </div>
            </div>
            <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-[var(--track)]">
              <div className="btn-grad h-full rounded-full" style={{ width: `${Math.min(100, ((usedToday ?? 0) / Math.max(1, cap)) * 100)}%` }} />
            </div>
            <p className="mt-1.5 text-xs text-muted">{usedToday ?? 0} of {cap} used today</p>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center">
              {[["Sent this week", sentWeek ?? 0], ["Waiting to send", queued], ["Drafts to review", drafts]].map(([l, n]) => (
                <div key={l as string} className="rounded-2xl bg-[var(--glass)] px-2 py-3"><p className="font-display text-[24px] leading-none tabular">{n}</p><p className="mt-1 text-[11px] font-semibold text-muted">{l}</p></div>
              ))}
            </div>
          </Panel>
        </Section>

        {/* 9. interviews */}
        <Section title="Upcoming interviews" href="/tracker" cta="Tracker">
          <Panel className="p-4">
            {(upcoming ?? []).length ? (
              <ul className="space-y-2">
                {upcoming!.map((iv) => (
                  <li key={iv.id}>
                    <Link href={`/jobs/${iv.id}/interview`} className="glass-flat hover-lift flex items-center gap-3 rounded-[20px] p-3">
                      <IconDot lime className="h-11 w-11"><CalendarClock size={18} /></IconDot>
                      <span className="min-w-0 flex-1"><span className="block truncate font-bold">{iv.title}{iv.company && `, ${iv.company}`}</span>
                        <span className="block text-xs text-muted">{dateTime(iv.interview_at as string)}</span></span>
                      <span className="btn-grad flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-bold"><Mic size={12} /> Practise</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="flex items-center gap-4 p-2">
                <IconDot className="h-12 w-12"><CalendarClock size={20} /></IconDot>
                <p className="text-sm text-muted">No interviews scheduled yet. When you add one on a job page, it shows up here with a practice button.</p>
              </div>
            )}
          </Panel>
        </Section>
      </div>

      {/* 8. progress */}
      <Section title="Application progress" href="/tracker" cta="Open tracker">
        <StepCards steps={[
          { icon: <Inbox size={18} />, tone: "violet", label: "To review", value: s.status.new ?? 0, href: "/jobs?view=cards&status=new" },
          { icon: <Bookmark size={18} />, tone: "yellow", label: "Saved", value: s.status.saved ?? 0, href: "/tracker" },
          { icon: <Send size={18} />, tone: "mint", label: "Applied", value: s.status.applied ?? 0, href: "/tracker" },
          { icon: <MessagesSquare size={18} />, tone: "orange", label: "Interviewing", value: s.status.interview ?? 0, href: "/tracker" },
          { icon: <Trophy size={18} />, tone: "pink", label: "Offers", value: s.status.offer ?? 0, href: "/tracker" },
        ]} />
        <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-[var(--track)]" role="img" aria-label="Funnel from found to offer">
          {funnel.slice(1).map((n, i) => (
            <div key={i} style={{ width: `${(n / Math.max(1, funnel[0])) * 100}%`, background: ["#9fd0ff", "#7bbcff", "#c4b5ff", "#ff9fc2"][i] }} />
          ))}
        </div>
        <p className="mt-1.5 px-1 text-xs text-muted">{funnel[2]} applied from {funnel[0]} found · {funnel[3]} reached interview</p>
      </Section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        {/* 10. insights */}
        <Section title="Career insights" href="/insights" cta="Insights">
          <Panel className="p-5">
            <PanelTitle aside={<span className="text-xs text-faint">Last 14 days</span>}>New roles found</PanelTitle>
            <DayBars days={s.by_day} />
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <div className="rounded-[20px] bg-[var(--glass)] p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-faint">Skills to learn</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {gaps.length ? gaps.map(([g, n]) => <span key={g} className="rounded-full bg-[var(--surface)] px-2.5 py-1 text-xs font-bold">{g} <span className="text-faint">{n}</span></span>)
                    : <span className="text-sm text-muted">No clear gaps yet.</span>}
                </div>
              </div>
              <div className="rounded-[20px] bg-[var(--glass)] p-4">
                <p className="text-xs font-bold uppercase tracking-wider text-faint">Best source</p>
                <p className="mt-1 font-display text-[20px]">{s.by_source[0]?.name ?? "–"}</p>
                <p className="text-xs text-muted">{s.by_source[0]?.n ?? 0} roles · average match {s.avg_score ?? "–"}%</p>
              </div>
            </div>
            <AskButton q="Look at my insights. What should I change to get more interviews?" className={cn(btn.base, btn.soft, "mt-4")}>
              <Sparkles size={15} /> Ask Sky what to improve
            </AskButton>
          </Panel>
        </Section>

        {/* 11. resume health */}
        <Section title="Resume health" href="/profile" cta="Edit profile">
          <Panel className="p-5">
            <div className="flex items-center gap-5">
              <div className="orb shrink-0" style={{ "--p": health.score, "--tone": scoreTone(health.score), width: 104, height: 104 } as React.CSSProperties}>
                <span className="flex flex-col items-center"><span className="font-display text-[30px] leading-none" style={{ color: scoreTone(health.score) }}>{health.score}</span>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted">ATS score</span></span>
              </div>
              <div className="min-w-0">
                <p className="font-display text-[18px]">{health.score >= 80 ? "Looking strong!" : health.score >= 60 ? "Good, a few quick wins left" : "Let's polish it up"}</p>
                <p className="text-sm text-muted">Your CV covers {Math.round(health.coverage * 100)}% of the top skills your matches ask for.</p>
              </div>
            </div>
            <ul className="mt-4 grid gap-1.5 sm:grid-cols-2">
              {health.checks.map((c) => (
                <li key={c.label} className="flex items-start gap-2 text-sm" title={c.ok ? undefined : c.tip}>
                  {c.ok ? <Check size={16} className="mt-0.5 shrink-0 text-good" /> : <X size={16} className="mt-0.5 shrink-0 text-rose" />}
                  <span className={c.ok ? "" : "text-muted"}>{c.label}</span>
                </li>
              ))}
            </ul>
            {health.missing.length > 0 && (
              <p className="mt-3 text-xs text-muted">Missing keywords: <b className="text-ink">{health.missing.slice(0, 5).join(", ")}</b></p>
            )}
            <AskButton q="How can I improve my CV for the jobs I'm matching with?" className={cn(btn.base, btn.primary, "mt-4")}>
              <FileCheck2 size={15} /> Improve my CV with Sky
            </AskButton>
          </Panel>
        </Section>
      </div>

      {/* 12. recently viewed */}
      {(viewed ?? []).length > 0 && (
        <Section title="Recently viewed" sub="Pick up where you left off">
          <Rail>{((viewed ?? []) as CardJob[]).map((j, i) => <JobCard key={j.id} job={j} i={i + 3} />)}</Rail>
        </Section>
      )}

      {/* 13. saved */}
      <Section title="Saved jobs" href="/tracker" cta="Tracker">
        {(saved ?? []).length ? <Rail>{((saved ?? []) as CardJob[]).map((j, i) => <JobCard key={j.id} job={j} i={i + 4} />)}</Rail>
          : <Panel className="flex items-center gap-4 p-5"><IconDot className="h-12 w-12"><Bookmark size={20} /></IconDot>
              <p className="text-sm text-muted">Nothing saved yet. Tap the bookmark on any job, or swipe right in <Link href="/jobs?view=cards&status=new" className="font-bold text-lagoon">card view</Link>.</p></Panel>}
      </Section>

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel className="p-5"><PanelTitle>Where the roles are</PanelTitle>
          <Bars items={s.by_country.map((c) => ({ ...c, name: `${flagOf(c.name)} ${c.name}` }))} tone="#7bbcff" /></Panel>
        <Panel className="p-5"><PanelTitle>Match quality</PanelTitle><ScoreBands bands={s.score_bands} /></Panel>
        <Panel className="p-5"><PanelTitle aside={<Link href="/usage" className="text-xs font-bold text-lagoon"><Eye size={13} className="mr-1 inline" />Usage</Link>}>Last scan</PanelTitle>
          <LastRun run={s.last_run} /></Panel>
      </div>

      {/* 14. motivation */}
      <Motivation initial={w.motivation} />
    </div>
  );
}

function DayBars({ days }: { days: Stats["by_day"] }) {
  const max = Math.max(1, ...days.map((d) => d.n));
  return (
    <div className="flex h-36 items-end gap-1.5" role="img" aria-label="New roles per day over the last 14 days">
      {days.map((d, i) => (
        <div key={d.day} className="group relative flex h-full flex-1 flex-col justify-end">
          <div className="origin-bottom rounded-full transition-transform duration-300 ease-[cubic-bezier(.34,1.56,.64,1)] group-hover:scale-y-105"
            style={{
              height: `${Math.max(5, (d.n / max) * 100)}%`,
              background: i === days.length - 1 ? "#ff9fc2" : d.n ? "#8ec5ff" : "var(--track)",
              opacity: i === days.length - 1 || !d.n ? 1 : 0.55 + 0.45 * (d.n / max),
            }} />
          <span className="pointer-events-none absolute -top-8 left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded-lg bg-[var(--glass-strong)] px-2 py-1 text-[11px] font-semibold group-hover:block">
            {shortDate(d.day)}: {d.n}
          </span>
        </div>
      ))}
    </div>
  );
}

function Bars({ items, tone }: { items: { name: string; n: number }[]; tone: string }) {
  const max = Math.max(1, ...items.map((i) => i.n));
  if (!items.length) return <p className="text-sm text-muted">No data yet.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {items.map((it) => (
        <li key={it.name}>
          <div className="mb-1 flex justify-between text-sm"><span className="truncate font-medium">{it.name}</span><span className="tabular font-semibold text-muted">{it.n}</span></div>
          <div className="h-3 overflow-hidden rounded-full bg-[var(--track)]">
            <div className="h-full rounded-full" style={{ width: `${(it.n / max) * 100}%`, background: tone }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function ScoreBands({ bands }: { bands: Stats["score_bands"] }) {
  const rows = [
    { label: "Strong (75+)", n: bands.high, tone: scoreTone(80), href: "/jobs?min=75" },
    { label: "Partial (50–74)", n: bands.mid, tone: scoreTone(60), href: "/jobs?min=50" },
    { label: "Weak (under 50)", n: bands.low, tone: scoreTone(10), href: "/jobs" },
    { label: "Not scored yet", n: bands.unscored, tone: "var(--faint)", href: "/jobs?sort=new" },
  ];
  const total = Math.max(1, rows.reduce((a, r) => a + r.n, 0));
  return (
    <div>
      <div className="flex h-5 overflow-hidden rounded-full bg-[var(--track)]">
        {rows.map((r) => r.n > 0 && <div key={r.label} className="border-r-2 border-[var(--edge)] last:border-r-0" style={{ width: `${(r.n / total) * 100}%`, background: r.tone }} />)}
      </div>
      <ul className="mt-4 flex flex-col gap-2 text-sm">
        {rows.map((r) => (
          <li key={r.label}>
            <Link href={r.href} className="flex items-center gap-2 hover:text-ink">
              <span className="h-3 w-3 rounded-full" style={{ background: r.tone }} />
              <span className="flex-1 text-muted">{r.label}</span>
              <span className="tabular font-semibold">{r.n}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LastRun({ run }: { run: Stats["last_run"] }) {
  if (!run) return <p className="text-sm text-muted">No scan recorded yet. Scans run every hour.</p>;
  return (
    <div className="text-sm">
      <p className="flex items-center gap-2 text-muted"><Clock size={15} /> {timeAgo(run.started_at)}</p>
      <dl className="mt-3 grid grid-cols-3 gap-2">
        {([["Fetched", run.fetched, "tile-dark"], ["Matched", run.matched, "tile-yellow"], ["New", run.new_jobs, "tile-violet"]] as const).map(([l, n, t]) => (
          <div key={l} className={cn("tile rounded-[18px] px-3 py-2.5", t)}>
            <dt className="text-xs font-bold">{l}</dt><dd className="font-display text-[26px] leading-tight tabular">{n}</dd>
          </div>
        ))}
      </dl>
      {run.errors?.length > 0 && (
        <ul className="mt-3 space-y-1">
          {run.errors.map((e) => (
            <li key={e} className="flex gap-2 text-amber"><TriangleAlert size={15} className="mt-0.5 shrink-0" /><span className="line-clamp-2">{e}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}
