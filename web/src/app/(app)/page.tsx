import Link from "next/link";
import { TriangleAlert, Clock, Inbox, Mic, Radar, Bookmark, Send, MessagesSquare, Trophy, CalendarClock, Bot, FileCheck2, Check, X, Sparkles, Eye, MessageCircle, ArrowRight } from "lucide-react";
import { createClient } from "@/lib/db/server";
import type { Profile, Stats } from "@/lib/types";
import { Panel, PanelTitle, Empty, IconDot, btn } from "@/components/ui";
import { StepCards } from "@/components/step-cards";
import { WelcomeHero, Section, JobsHub, CompanyList, QuickSearch, AskButton, type CardJob } from "@/components/home";
import { cn, dateTime, flagOf, num, scoreTone, shortDate, timeAgo } from "@/lib/format";
import { focus } from "@/lib/fields";
import { welcome, MOTIVATION } from "@/lib/greetings";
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
    { data: viewed }, { data: saved }, { data: st }, { count: queued }, { count: drafts }, { count: sentWeek }, { count: usedToday }, { data: demandRows }, { count: toMessage }] = await Promise.all([
    supabase.rpc("dashboard_stats"),
    supabase.from("profile").select("*").eq("id", 1).maybeSingle(),
    supabase.from("jobs").select(CARD).in("status", ["new", "saved"]).eq("nationality_restricted", false)
      .gte("found_at", new Date(now - 21 * 86400e3).toISOString()).order("ai_score", { ascending: false, nullsFirst: false }).limit(250),
    supabase.from("jobs").select(CARD).in("status", ["new", "saved"]).gte("ai_score", 55).eq("nationality_restricted", false)
      .order("found_at", { ascending: false }).limit(80),
    supabase.from("jobs").select(CARD).neq("status", "hidden").order("found_at", { ascending: false }).limit(12),
    supabase.from("jobs").select("company,ai_score").gte("ai_score", 70).neq("status", "hidden").neq("company", "").limit(600),
    supabase.from("jobs").select("id,title,company,interview_at,interview_note")
      .gte("interview_at", new Date(now - 2 * 3600e3).toISOString()).order("interview_at").limit(4),
    supabase.from("jobs").select(CARD).not("viewed_at", "is", null).order("viewed_at", { ascending: false }).limit(12),
    supabase.from("jobs").select(CARD).eq("status", "saved").order("status_updated_at", { ascending: false, nullsFirst: false }).limit(12),
    supabase.from("settings").select("apply_mode,config").eq("id", 1).maybeSingle(),
    supabase.from("outbox").select("job_id", { count: "exact", head: true }).eq("state", "approved"),
    supabase.from("outbox").select("job_id", { count: "exact", head: true }).eq("state", "draft"),
    supabase.from("outbox").select("job_id", { count: "exact", head: true }).eq("state", "sent").gte("sent_at", new Date(now - 7 * 86400e3).toISOString()),
    supabase.from("outbox").select("job_id", { count: "exact", head: true }).neq("mode", "manual").gte("created_at", omanDayStart(now)),
    supabase.from("jobs").select("matched_skills,missing_skills").gte("ai_score", 60).gte("found_at", since60).order("found_at", { ascending: false }).limit(400),
    supabase.from("hr_contacts").select("contact_key", { count: "exact", head: true }).eq("state", "new").not("phone", "is", null),
  ]);
  const s = stats as Stats | null;
  const profile = prof as Profile | null;
  const firstName = (profile?.full_name ?? "").split(" ")[0];
  // eslint-disable-next-line react-hooks/purity -- a fresh greeting on every visit
  const w = welcome(Math.floor(Math.random() * 1000));

  if (!s || s.total === 0) {
    return (
      <div className="space-y-6">
        <WelcomeHero name={firstName} hello={w.hello} headline={w.headline} subtitle={w.subtitle} quote={w.motivation} toReview={0} stats={[]} />
        <Empty title="No jobs yet" icon={<Radar size={24} />}>Scans run every hour, with the full scan at 8:00 Oman time. Set what and where to search in Settings.</Empty>
      </div>
    );
  }

  const cfg = (st?.config ?? {}) as { search?: { roles?: string[]; skills?: string[]; locations?: { country: string; city: string }[] }; apply?: { min_score?: number; daily_cap?: number; rule?: string; min_monthly_inr?: number } };
  const mySkills = new Set((profile?.skills ?? []).map((x) => x.toLowerCase()));
  const fit = ((fitPool ?? []) as CardJob[])
    .map((j) => ({ j, n: (j.matched_skills ?? []).filter((x) => mySkills.has(x.toLowerCase())).length + (j.matched_skills?.length ?? 0) / 10 }))
    .sort((a, b) => b.n - a.n || (b.j.ai_score ?? 0) - (a.j.ai_score ?? 0)).slice(0, 12).map((x) => x.j);
  const coMap = new Map<string, { n: number; best: number }>();
  for (const r of strong ?? []) {
    const c = coMap.get(r.company) ?? { n: 0, best: 0 };
    coMap.set(r.company, { n: c.n + 1, best: Math.max(c.best, r.ai_score ?? 0) });
  }
  const companies = [...coMap.entries()].sort((a, b) => b[1].n - a[1].n || b[1].best - a[1].best).slice(0, 7).map(([name, v]) => ({ name, ...v }));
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
  // the roles to go for first, India before abroad, and a fresh posting before an old one (same order as radar/fields.py)
  const rank = (j: CardJob) => (j.ai_score ?? 0) + (focus(j.title) ? 15 : 0) - ((j.country || "India") === "India" ? 0 : 20) - (now - Date.parse(j.found_at)) / 86400e3;
  const top = ((picks ?? []) as CardJob[]).sort((a, b) => rank(b) - rank(a)).slice(0, 12);
  const roles = [...(cfg.search?.roles ?? []), ...(cfg.search?.skills ?? [])].slice(0, 10);
  const places = (cfg.search?.locations ?? []).map((l) => l.city || l.country).slice(0, 10);
  const funnel = [s.total, (s.status.saved ?? 0) + (s.status.applied ?? 0) + (s.status.interview ?? 0) + (s.status.offer ?? 0),
    (s.status.applied ?? 0) + (s.status.interview ?? 0) + (s.status.offer ?? 0), (s.status.interview ?? 0) + (s.status.offer ?? 0), s.status.offer ?? 0];

  return (
    <div className="space-y-6 md:space-y-7">
      <WelcomeHero name={firstName} hello={w.hello} headline={w.headline} subtitle={w.subtitle} quote={MOTIVATION[(now / 86400e3 | 0) % MOTIVATION.length]}
        toReview={s.status.new ?? 0}
        stats={[
          { label: "New today", value: s.new_today ?? 0, tone: "#a78bfa", href: "/jobs?status=new&sort=new" },
          { label: "Strong matches", value: s.strong, tone: "#34d399", href: "/jobs?min=75" },
          { label: "To review", value: s.status.new ?? 0, tone: "#fbbf24", href: "/jobs?view=cards&status=new" },
          { label: "Applied", value: s.status.applied ?? 0, tone: "#38bdf8", href: "/tracker" },
        ]} />

      {(toMessage ?? 0) > 0 && (
        <Link href="/contacts" className="reveal glass hover-lift flex items-center gap-3 rounded-[18px] p-3.5 md:p-4">
          <IconDot lime className="h-11 w-11"><MessageCircle size={20} /></IconDot>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold leading-tight">{num(toMessage!)} recruiter{toMessage === 1 ? "" : "s"} to message on WhatsApp</span>
            <span className="mt-0.5 block text-[13px] text-muted">The message for each job is written. One tap opens the chat.</span>
          </span>
          <ArrowRight size={18} className="shrink-0 text-muted" />
        </Link>
      )}

      <JobsHub tabs={[
        { key: "picks", label: "Top picks", jobs: top, href: "/jobs?sort=score" },
        { key: "fit", label: "Profile fit", jobs: fit, href: "/jobs?min=55", skills: true, empty: "Add skills to your profile to see jobs that fit them." },
        { key: "fresh", label: "Fresh", jobs: (recent ?? []) as CardJob[], href: "/jobs?sort=new" },
        { key: "saved", label: "Saved", jobs: (saved ?? []) as CardJob[], href: "/jobs?status=saved", total: s.status.saved ?? 0, empty: "Nothing saved yet. Tap the bookmark on any job." },
        { key: "viewed", label: "Viewed", jobs: (viewed ?? []) as CardJob[], href: "/jobs", empty: "Jobs you open show up here." },
      ]} />

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel className="reveal flex flex-col p-5">
          <PanelTitle aside={<Link href="/settings#auto-apply" className="text-[13px] font-medium text-[#b9a6ff] hover:text-white">Settings →</Link>}>Auto-apply agent</PanelTitle>
          <div className="flex items-center gap-3">
            <IconDot lime className="h-11 w-11"><Bot size={20} /></IconDot>
            <div className="min-w-0">
              <p className="text-[15px] font-semibold leading-tight">{mode === "full_auto" ? "Sending automatically" : mode === "auto_score" ? "Drafting, you approve" : "You send each one"}</p>
              <p className="mt-0.5 text-[13px] text-muted">{cfg.apply?.rule === "my_fields" || cfg.apply?.rule === "fresher_pay"
                ? "Your fields, then any-graduate jobs"
                : `Matches of ${cfg.apply?.min_score ?? 80}%+`}, up to {cap} a day</p>
            </div>
          </div>
          <div className="mt-5 h-2 overflow-hidden rounded-full bg-[var(--track)]">
            <div className="h-full rounded-full [background-image:var(--grad)] shadow-[0_0_14px_rgba(139,92,246,0.8)]" style={{ width: `${Math.min(100, ((usedToday ?? 0) / Math.max(1, cap)) * 100)}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-muted">{usedToday ?? 0} of {cap} used today</p>
          <div className="mt-auto grid grid-cols-3 gap-2 pt-4 text-center">
            {([["Sent (7d)", sentWeek ?? 0], ["Queued", queued ?? 0], ["Drafts", drafts ?? 0]] as const).map(([l, n]) => (
              <div key={l} className="rounded-[14px] border border-[var(--stroke)] bg-[var(--glass)] px-2 py-3"><p className="font-display text-[22px] leading-none tabular">{num(n)}</p><p className="mt-1 text-[11px] text-muted">{l}</p></div>
            ))}
          </div>
        </Panel>

        <Panel className="reveal flex flex-col p-5">
          <PanelTitle aside={<Link href="/tracker" className="text-[13px] font-medium text-[#b9a6ff] hover:text-white">Tracker →</Link>}>Upcoming interviews</PanelTitle>
          {(upcoming ?? []).length ? (
            <ul className="space-y-2">
              {upcoming!.map((iv) => (
                <li key={iv.id}>
                  <Link href={`/jobs/${iv.id}/interview`} className="glass-flat hover-lift flex items-center gap-3 rounded-[14px] p-3">
                    <IconDot lime className="h-10 w-10"><CalendarClock size={17} /></IconDot>
                    <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-semibold">{iv.title}{iv.company && `, ${iv.company}`}</span>
                      <span className="block text-xs text-muted">{dateTime(iv.interview_at as string)}</span></span>
                    <span className="flex items-center gap-1 rounded-full [background-image:var(--grad)] px-2.5 py-1 text-xs font-semibold"><Mic size={12} /> Practise</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 py-4 text-center">
              <IconDot className="h-12 w-12"><CalendarClock size={20} /></IconDot>
              <p className="max-w-[260px] text-[13px] text-muted">No interviews yet. Add one on a job page and it shows here with a practice button.</p>
            </div>
          )}
        </Panel>

        <Panel className="reveal flex flex-col p-5">
          <PanelTitle aside={<Link href="/profile" className="text-[13px] font-medium text-[#b9a6ff] hover:text-white">Profile →</Link>}>Resume health</PanelTitle>
          <div className="flex items-center gap-4">
            <div className="orb orb-lg shrink-0" style={{ "--p": health.score, "--tone": scoreTone(health.score), width: 88, height: 88 } as React.CSSProperties}>
              <span className="flex flex-col items-center"><span className="font-display text-[26px] leading-none" style={{ color: scoreTone(health.score) }}>{health.score}</span>
                <span className="mt-0.5 text-[9px] font-semibold uppercase tracking-[0.14em] text-muted">ATS</span></span>
            </div>
            <div className="min-w-0">
              <p className="text-[15px] font-semibold">{health.score >= 80 ? "Looking strong" : health.score >= 60 ? "A few quick wins left" : "Let's polish it"}</p>
              <p className="mt-0.5 text-[13px] text-muted">Covers {Math.round(health.coverage * 100)}% of the skills your matches ask for.</p>
            </div>
          </div>
          <ul className="mt-4 grid gap-1.5">
            {health.checks.slice(0, 4).map((c) => (
              <li key={c.label} className="flex items-start gap-2 text-[13px]" title={c.ok ? undefined : c.tip}>
                {c.ok ? <Check size={15} className="mt-0.5 shrink-0 text-good" /> : <X size={15} className="mt-0.5 shrink-0 text-rose" />}
                <span className={c.ok ? "" : "text-muted"}>{c.label}</span>
              </li>
            ))}
          </ul>
          <div className="mt-auto pt-4">
            <AskButton q="How can I improve my CV for the jobs I'm matching with?" className={cn(btn.base, btn.soft, "w-full")}>
              <FileCheck2 size={15} /> Improve my CV with Sky
            </AskButton>
          </div>
        </Panel>
      </div>

      <Section title="Application pipeline" href="/tracker" cta="Open tracker">
        <StepCards steps={[
          { icon: <Inbox size={17} />, tone: "violet", label: "To review", value: s.status.new ?? 0, href: "/jobs?view=cards&status=new" },
          { icon: <Bookmark size={17} />, tone: "yellow", label: "Saved", value: s.status.saved ?? 0, href: "/tracker" },
          { icon: <Send size={17} />, tone: "mint", label: "Applied", value: s.status.applied ?? 0, href: "/tracker" },
          { icon: <MessagesSquare size={17} />, tone: "orange", label: "Interviewing", value: s.status.interview ?? 0, href: "/tracker" },
          { icon: <Trophy size={17} />, tone: "pink", label: "Offers", value: s.status.offer ?? 0, href: "/tracker" },
        ]} />
        <div className="mt-4 flex h-2 gap-0.5 overflow-hidden rounded-full bg-[var(--track)]" role="img" aria-label="Funnel from found to offer">
          {funnel.slice(1).map((n, i) => (
            <div key={i} style={{ width: `${(n / Math.max(1, funnel[0])) * 100}%`, background: ["#a78bfa", "#818cf8", "#38bdf8", "#34d399"][i] }} />
          ))}
        </div>
        <p className="mt-1.5 px-0.5 text-xs text-muted">{num(funnel[2])} applied from {num(funnel[0])} found · {num(funnel[3])} reached interview</p>
      </Section>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <Panel className="reveal p-5">
          <PanelTitle aside={<span className="text-xs text-faint">Last 14 days</span>}>New roles found</PanelTitle>
          <DayBars days={s.by_day} />
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="rounded-[16px] border border-[var(--stroke)] bg-[var(--glass)] p-4">
              <p className="eyebrow">Skills to learn</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {gaps.length ? gaps.map(([g, n]) => <span key={g} className="rounded-full border border-[var(--stroke)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium">{g} <span className="text-faint">{n}</span></span>)
                  : <span className="text-sm text-muted">No clear gaps yet.</span>}
              </div>
            </div>
            <div className="rounded-[16px] border border-[var(--stroke)] bg-[var(--glass)] p-4">
              <p className="eyebrow">Best source</p>
              <p className="mt-1.5 font-display text-[20px]">{s.by_source[0]?.name ?? "–"}</p>
              <p className="text-xs text-muted">{num(s.by_source[0]?.n ?? 0)} roles · average match {s.avg_score ?? "–"}%</p>
            </div>
          </div>
          <AskButton q="Look at my insights. What should I change to get more interviews?" className={cn(btn.base, btn.soft, "mt-4")}>
            <Sparkles size={15} /> Ask Sky what to improve
          </AskButton>
        </Panel>
        <Panel className="reveal p-5">
          <PanelTitle aside={<Link href="/insights" className="text-[13px] font-medium text-[#b9a6ff] hover:text-white">Insights →</Link>}>Companies hiring for you</PanelTitle>
          {companies.length ? <CompanyList items={companies} /> : <p className="text-sm text-muted">Strong matches will show their companies here.</p>}
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel className="reveal p-5"><PanelTitle>Where the roles are</PanelTitle>
          <Bars items={s.by_country.map((c) => ({ ...c, name: `${flagOf(c.name)} ${c.name}` }))} /></Panel>
        <Panel className="reveal p-5"><PanelTitle>Match quality</PanelTitle><ScoreBands bands={s.score_bands} /></Panel>
        <Panel className="reveal p-5"><PanelTitle aside={<Link href="/usage" className="text-[13px] font-medium text-[#b9a6ff] hover:text-white"><Eye size={13} className="mr-1 inline" />Usage</Link>}>Last scan</PanelTitle>
          <LastRun run={s.last_run} /></Panel>
      </div>

      <Section title="Quick search" sub="Tap a role or place, or type anything">
        <Panel className="p-5"><QuickSearch roles={roles} places={places} /></Panel>
      </Section>
    </div>
  );
}

function DayBars({ days }: { days: Stats["by_day"] }) {
  const max = Math.max(1, ...days.map((d) => d.n));
  return (
    <div className="flex h-36 items-end gap-1.5" role="img" aria-label="New roles per day over the last 14 days">
      {days.map((d, i) => (
        <div key={d.day} className="group relative flex h-full flex-1 flex-col justify-end">
          <div className="origin-bottom rounded-[6px] transition-transform duration-300 ease-[cubic-bezier(.34,1.56,.64,1)] group-hover:scale-y-105"
            style={{
              height: `${Math.max(5, (d.n / max) * 100)}%`,
              background: i === days.length - 1 ? "linear-gradient(to top,#22d3ee,#a78bfa)" : d.n ? "linear-gradient(to top,rgba(99,102,241,0.55),rgba(167,139,250,0.9))" : "var(--track)",
              opacity: i === days.length - 1 || !d.n ? 1 : 0.5 + 0.5 * (d.n / max),
              boxShadow: i === days.length - 1 ? "0 0 18px rgba(34,211,238,0.5)" : undefined,
            }} />
          <span className="pointer-events-none absolute -top-8 left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded-lg border border-[var(--stroke-strong)] bg-[var(--surface-2)] px-2 py-1 text-[11px] font-semibold group-hover:block">
            {shortDate(d.day)}: {num(d.n)}
          </span>
        </div>
      ))}
    </div>
  );
}

function Bars({ items }: { items: { name: string; n: number }[] }) {
  const max = Math.max(1, ...items.map((i) => i.n));
  if (!items.length) return <p className="text-sm text-muted">No data yet.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {items.map((it) => (
        <li key={it.name}>
          <div className="mb-1 flex justify-between text-sm"><span className="truncate font-medium">{it.name}</span><span className="tabular font-semibold text-muted">{num(it.n)}</span></div>
          <div className="h-2 overflow-hidden rounded-full bg-[var(--track)]">
            <div className="h-full rounded-full [background-image:var(--grad)]" style={{ width: `${(it.n / max) * 100}%` }} />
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
      <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-[var(--track)]">
        {rows.map((r) => r.n > 0 && <div key={r.label} style={{ width: `${(r.n / total) * 100}%`, background: r.tone }} />)}
      </div>
      <ul className="mt-4 flex flex-col gap-2 text-sm">
        {rows.map((r) => (
          <li key={r.label}>
            <Link href={r.href} className="flex items-center gap-2 hover:text-ink">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: r.tone, boxShadow: `0 0 8px ${r.tone}` }} />
              <span className="flex-1 text-muted">{r.label}</span>
              <span className="tabular font-semibold">{num(r.n)}</span>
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
          <div key={l} className={cn("tile rounded-[14px] px-3 py-2.5", t)}>
            <dt className="text-xs text-muted">{l}</dt><dd className="font-display text-[24px] leading-tight tabular">{num(n)}</dd>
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
