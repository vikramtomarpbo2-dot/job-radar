import Link from "next/link";
import { ArrowUpRight, MapPin, Building2, TriangleAlert, Sparkles, Clock, Inbox, Mic } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { LIST_COLUMNS, type JobListItem, type Stats } from "@/lib/types";
import { Panel, PanelTitle, PageHeader, ScoreOrb, Chip, btn, Empty, PillButtonInner } from "@/components/ui";
import { StepCards } from "@/components/step-cards";
import { CountUp } from "@/components/count-up";
import { cn, dateTime, flagOf, greeting, scoreTone, scoreWord, shortDate, timeAgo } from "@/lib/format";

export const metadata = { title: "Dashboard" };

export default async function Dashboard() {
  const supabase = await createClient();
  const [{ data: stats }, { data: top }, { data: prof }, { data: upcoming }] = await Promise.all([
    supabase.rpc("dashboard_stats"),
    supabase.from("jobs").select(LIST_COLUMNS + ",ai_reason")
      .in("status", ["new", "saved"]).eq("nationality_restricted", false)
      .order("ai_score", { ascending: false, nullsFirst: false }).order("keyword_score", { ascending: false })
      .limit(7),
    supabase.from("profile").select("full_name").eq("id", 1).maybeSingle(),
    supabase.from("jobs").select("id,title,company,interview_at,interview_note")
      // eslint-disable-next-line react-hooks/purity -- server component, rendered per request
      .gte("interview_at", new Date(Date.now() - 2 * 3600e3).toISOString()).order("interview_at").limit(3),
  ]);
  const firstName = (prof?.full_name ?? "").split(" ")[0];
  const s = stats as Stats | null;
  const jobs = (top ?? []) as unknown as (JobListItem & { ai_reason: string | null })[];
  const [best, ...rest] = jobs;

  if (!s || s.total === 0) {
    return (
      <div className="space-y-6">
        <PageHeader emoji={greetingEmoji()} title={`${greeting()}${firstName ? `, ${firstName}` : ""}`} sub="Your job search at a glance." />
        <Empty title="No jobs yet" emoji="📡">
          Scans run every hour, with the full scan at 8:00 Oman time. You can also start one from GitHub Actions.
        </Empty>
      </div>
    );
  }

  const mood = greetingEmoji();

  return (
    <div className="space-y-8">
      <section className="grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="tile tile-hero reveal relative overflow-hidden rounded-[32px] p-6 md:p-8" style={{ boxShadow: "6px 6px 0 var(--edge-shadow)" }}>
          <Doodles />
          <div className="relative">
            <p className="inline-flex items-center gap-2 rounded-full border-2 border-[var(--c-ink)] bg-white px-3 py-1 text-sm font-bold text-[var(--c-ink)]">
              <span aria-hidden="true">{mood}</span> {greeting()}{firstName ? `, ${firstName}` : ""}
            </p>
            <h1 className="mt-5 font-display text-[2.9rem] leading-[0.92] drop-shadow-[2px_2px_0_rgba(28,20,51,0.35)] md:text-[4.4rem]">
              {s.new_today ? <><CountUp value={s.new_today} /> new roles<br />today 🎉</> : <>Your search,<br />at a glance ✨</>}
            </h1>
            <p className="mt-4 max-w-md text-[16px] font-medium leading-relaxed text-white/90">
              {s.strong} strong matches out of {s.total} open roles{s.avg_score != null && <>, average match {s.avg_score}%</>}.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link href="/jobs?status=new&sort=new" className={btn.pill}>
                <PillButtonInner icon={<Inbox size={18} />}>Review {s.status.new ?? 0} new</PillButtonInner>
              </Link>
              <Link href="/tracker" className="rounded-full px-3 py-2 text-sm font-bold text-white underline decoration-2 underline-offset-4 hover:decoration-[var(--c-yellow)]">
                Open tracker →
              </Link>
            </div>
          </div>
        </div>

        {best ? (
          <Link href={`/jobs/${best.id}`} className="glass-strong sticker reveal group relative flex flex-col rounded-[32px] p-6 md:p-7"
            style={{ "--r": "1.2deg", "--d": 2 } as React.CSSProperties}>
            <span className="absolute -top-3.5 left-6 rotate-[-4deg] rounded-full border-2 border-[var(--c-ink)] bg-[var(--c-yellow)] px-3 py-1 text-xs font-bold uppercase tracking-wider text-[var(--c-ink)]">
              ⭐ Today&apos;s best match
            </span>
            <div className="flex items-start gap-5 pt-2">
              <ScoreOrb score={best.ai_score} size={104} label />
              <div className="min-w-0 flex-1">
                <h2 className="font-display text-[1.7rem] leading-[1.02] md:text-[2rem]">{best.title}</h2>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {best.company && <Chip><Building2 size={13} />{best.company}</Chip>}
                  {best.location && <Chip><MapPin size={13} />{flagOf(best.country)} {best.location.split(",")[0]}</Chip>}
                  <Chip tone="good">{scoreWord(best.ai_score)}</Chip>
                </div>
              </div>
            </div>
            {best.ai_reason && <p className="mt-4 line-clamp-4 text-[15px] leading-relaxed text-muted">{best.ai_reason}</p>}
            <span className="mt-auto flex items-center justify-between gap-3 pt-5">
              <span className={cn(btn.base, btn.primary)}><Sparkles size={16} /> Open apply kit</span>
              <span className="grid h-11 w-11 place-items-center rounded-full border-2 border-[var(--edge)] transition-transform duration-300 group-hover:rotate-45">
                <ArrowUpRight size={20} />
              </span>
            </span>
          </Link>
        ) : (
          <Empty title="No matches to review" emoji="🌤️">New roles show up after the next scan.</Empty>
        )}
      </section>

      <StepCards steps={[
        { emoji: "📥", tone: "violet", label: "To review", value: s.status.new ?? 0, href: "/jobs?status=new" },
        { emoji: "🔖", tone: "yellow", label: "Saved", value: s.status.saved ?? 0, href: "/tracker" },
        { emoji: "🚀", tone: "sky", label: "Applied", value: s.status.applied ?? 0, href: "/tracker" },
        { emoji: "🎤", tone: "mint", label: "Interviewing", value: s.status.interview ?? 0, href: "/tracker" },
        { emoji: "🏆", tone: "pink", label: "Offers", value: s.status.offer ?? 0, href: "/tracker" },
      ]} />

      {(upcoming ?? []).length > 0 && (
        <Panel className="p-4 md:p-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <p className="flex items-center gap-2 font-display text-[22px] leading-none"><span aria-hidden="true">🗓️</span> Upcoming interviews</p>
            <ul className="flex flex-1 flex-col gap-2 md:flex-row md:justify-end">
              {upcoming!.map((iv) => (
                <li key={iv.id}>
                  <Link href={`/jobs/${iv.id}/interview`} className="glass-flat hover-lift flex items-center gap-3 rounded-2xl px-3 py-2">
                    <span className="min-w-0"><span className="block max-w-[260px] truncate text-sm font-semibold">{iv.title}{iv.company && `, ${iv.company}`}</span>
                      <span className="block text-xs text-muted">{dateTime(iv.interview_at as string)}</span></span>
                    <span className="flex items-center gap-1 rounded-full bg-lagoon px-2 py-1 text-xs font-semibold text-[var(--lagoon-ink)]"><Mic size={12} /> Practise</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </Panel>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel className="p-5 md:p-6">
          <PanelTitle emoji="👀" aside={<Link href="/jobs?sort=score" className="text-sm font-semibold text-lagoon hover:underline">See all →</Link>}>
            Up next for review
          </PanelTitle>
          <ul className="flex flex-col gap-2">
            {rest.map((j, i) => (
              <li key={j.id} className="reveal" style={{ "--d": 6 + i } as React.CSSProperties}>
                <Link href={`/jobs/${j.id}`} className="glass-flat hover-lift flex items-center gap-4 rounded-2xl p-3 pr-4">
                  <ScoreOrb score={j.ai_score} size={48} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{j.title}</p>
                    <p className="truncate text-sm text-muted">
                      {j.company}{j.company && j.location ? ", " : ""}{j.location}
                    </p>
                  </div>
                  <span className="hidden text-xs text-faint sm:block">{timeAgo(j.found_at)}</span>
                </Link>
              </li>
            ))}
            {rest.length === 0 && <p className="text-sm text-muted">Nothing else unreviewed right now.</p>}
          </ul>
        </Panel>

        <div className="flex flex-col gap-6">
          <Panel className="p-5 md:p-6">
            <PanelTitle emoji="📈" aside={<span className="text-xs font-medium text-faint">Last 14 days</span>}>New roles found</PanelTitle>
            <DayBars days={s.by_day} />
          </Panel>
          <Panel className="p-5 md:p-6">
            <PanelTitle emoji="🌍">Where the roles are</PanelTitle>
            <Bars items={s.by_country.map((c) => ({ ...c, name: `${flagOf(c.name)} ${c.name}` }))} tone="var(--c-violet)" />
          </Panel>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel className="p-5 md:p-6">
          <PanelTitle emoji="🎯">Match quality</PanelTitle>
          <ScoreBands bands={s.score_bands} />
        </Panel>
        <Panel className="p-5 md:p-6">
          <PanelTitle emoji="🛰️">Top sources</PanelTitle>
          <Bars items={s.by_source} tone="var(--c-orange)" />
        </Panel>
        <Panel className="p-5 md:p-6">
          <PanelTitle emoji="⏱️">Last scan</PanelTitle>
          <LastRun run={s.last_run} />
        </Panel>
      </div>
    </div>
  );
}

function greetingEmoji() {
  const g = greeting();
  return g === "Working late" ? "🌙" : g === "Good morning" ? "☀️" : g === "Good afternoon" ? "🌤️" : "🌆";
}

/** Floating shapes on the hero card. */
function Doodles() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      <span className="float-slow absolute -right-6 -top-6 h-28 w-28 rounded-full border-2 border-[var(--c-ink)] bg-[var(--c-yellow)]" style={{ "--r": "0deg" } as React.CSSProperties} />
      <span className="spin-slow absolute right-16 top-20 hidden text-[38px] sm:block">✳️</span>
      <span className="float-slow absolute bottom-6 right-8 h-14 w-14 rotate-12 rounded-[14px] border-2 border-[var(--c-ink)] bg-[var(--c-mint)]" style={{ "--r": "12deg", animationDelay: "-2s" } as React.CSSProperties} />
      <span className="float-slow absolute bottom-24 right-28 hidden h-6 w-6 rounded-full border-2 border-[var(--c-ink)] bg-[var(--c-sky)] md:block" style={{ animationDelay: "-1s" }} />
    </div>
  );
}

function DayBars({ days }: { days: Stats["by_day"] }) {
  const max = Math.max(1, ...days.map((d) => d.n));
  return (
    <div className="flex h-36 items-end gap-1.5" role="img" aria-label="New roles per day over the last 14 days">
      {days.map((d, i) => (
        <div key={d.day} className="group relative flex h-full flex-1 flex-col justify-end">
          <div className="origin-bottom rounded-t-[8px] rounded-b-[3px] border-[1.5px] border-[var(--edge)] transition-transform duration-300 ease-[cubic-bezier(.34,1.56,.64,1)] group-hover:scale-y-105"
            style={{
              height: `${Math.max(5, (d.n / max) * 100)}%`,
              background: i === days.length - 1 ? "var(--c-pink)" : d.n ? "var(--c-violet)" : "var(--track)",
              opacity: i === days.length - 1 || !d.n ? 1 : 0.55 + 0.45 * (d.n / max),
            }} />
          <span className="pointer-events-none absolute -top-8 left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded-lg border-[1.5px] border-[var(--edge)] bg-surface px-2 py-1 text-[11px] font-semibold group-hover:block">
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
          <div className="h-3 overflow-hidden rounded-full border-[1.5px] border-[var(--edge)] bg-[var(--track)]">
            <div className="h-full rounded-full border-r-[1.5px] border-[var(--edge)]" style={{ width: `${(it.n / max) * 100}%`, background: tone }} />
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
      <div className="flex h-5 overflow-hidden rounded-full border-2 border-[var(--edge)] bg-[var(--track)]">
        {rows.map((r) => r.n > 0 && <div key={r.label} className="border-r-2 border-[var(--edge)] last:border-r-0" style={{ width: `${(r.n / total) * 100}%`, background: r.tone }} />)}
      </div>
      <ul className="mt-4 flex flex-col gap-2 text-sm">
        {rows.map((r) => (
          <li key={r.label}>
            <Link href={r.href} className="flex items-center gap-2 hover:text-ink">
              <span className="h-3 w-3 rounded-full border-[1.5px] border-[var(--edge)]" style={{ background: r.tone }} />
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
        {([["Fetched", run.fetched, "tile-sky"], ["Matched", run.matched, "tile-yellow"], ["New", run.new_jobs, "tile-pink"]] as const).map(([l, n, t]) => (
          <div key={l} className={cn("tile rounded-[16px] px-3 py-2.5", t)} style={{ boxShadow: "2px 2px 0 var(--edge-shadow)" }}>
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
