import Link from "next/link";
import { ArrowUpRight, MapPin, Building2, TriangleAlert, Sparkles, Clock, Inbox, Mic, Radar, ChartNoAxesColumn, SquareKanban, Bookmark, Send, MessagesSquare, Trophy, CalendarClock } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { LIST_COLUMNS, type JobListItem, type Stats } from "@/lib/types";
import { Panel, PanelTitle, PageHeader, ScoreOrb, btn, Empty, IconDot } from "@/components/ui";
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
        <PageHeader icon={<Radar size={22} />} title={`${greeting()}${firstName ? `, ${firstName}` : ""}`} sub="Your job search at a glance." />
        <Empty title="No jobs yet" icon={<Radar size={24} />}>
          Scans run every hour, with the full scan at 8:00 Oman time. You can also start one from GitHub Actions.
        </Empty>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="glass-strong reveal rounded-[32px] p-5 md:p-7">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <IconDot lime className="h-12 w-12"><Radar size={21} /></IconDot>
              <div className="min-w-0">
                <p className="truncate text-sm text-muted">{greeting()}{firstName ? `, ${firstName}` : ""}</p>
                <p className="font-display text-[2.5rem] leading-none md:text-[3.1rem]">
                  <CountUp value={s.new_today ?? 0} /><span className="ml-2 text-base font-medium tracking-normal text-muted">new today</span>
                </p>
              </div>
            </div>
            <Link href="/insights" aria-label="Insights" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--glass)] hover:bg-[var(--glass-strong)]">
              <ChartNoAxesColumn size={18} />
            </Link>
          </div>
          <p className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted">
            <span className="rounded-full bg-[color-mix(in_srgb,var(--c-yellow)_16%,transparent)] px-2.5 py-0.5 font-semibold text-lagoon">{s.strong} strong matches</span>
            out of {s.total} open roles{s.avg_score != null && <> · average match {s.avg_score}%</>}
          </p>
          <WeekBars days={s.by_day.slice(-7)} />
          <div className="mt-6 grid grid-cols-2 gap-3">
            <Link href="/jobs?status=new&sort=new" className={cn(btn.base, btn.primary, "py-3.5 text-[15px]")}>
              <Inbox size={18} /> Review {s.status.new ?? 0}
            </Link>
            <Link href="/tracker" className={cn(btn.base, btn.ghost, "py-3.5 text-[15px]")}>
              <SquareKanban size={18} /> Tracker
            </Link>
          </div>
        </div>

        {best ? (
          <Link href={`/jobs/${best.id}`} className="tile tile-yellow sticker reveal group flex flex-col rounded-[32px] p-5 md:p-7" style={{ "--d": 2 } as React.CSSProperties}>
            <div className="flex items-start justify-between gap-3">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[var(--c-ink)] font-display text-lg text-[var(--c-yellow)]">
                {(best.company || best.title).charAt(0).toUpperCase()}
              </span>
              <span className="text-right">
                <span className="block font-display text-[2.4rem] leading-none tabular">{best.ai_score ?? "–"}<span className="text-lg">%</span></span>
                <span className="muted-ink text-xs font-medium">{scoreWord(best.ai_score)}</span>
              </span>
            </div>
            <p className="muted-ink mt-4 text-xs font-semibold uppercase tracking-wider">Today&apos;s best match</p>
            <h2 className="mt-1 font-display text-[1.6rem] leading-[1.05] md:text-[1.9rem]">{best.title}</h2>
            <p className="muted-ink mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              {best.company && <span className="flex items-center gap-1"><Building2 size={14} />{best.company}</span>}
              {best.location && <span className="flex items-center gap-1"><MapPin size={14} />{flagOf(best.country)} {best.location.split(",")[0]}</span>}
            </p>
            {best.ai_reason && <p className="muted-ink mt-3 line-clamp-3 text-[14px] leading-relaxed">{best.ai_reason}</p>}
            <span className="mt-auto flex items-center gap-3 pt-5">
              <span className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-[var(--c-yellow)] py-3 text-[15px] font-semibold"><Sparkles size={16} /> Open apply kit</span>
              <span className="grid h-12 w-12 place-items-center rounded-full bg-[var(--c-ink)] text-[var(--c-yellow)] transition-transform duration-300 group-hover:rotate-45">
                <ArrowUpRight size={20} />
              </span>
            </span>
          </Link>
        ) : (
          <Empty title="No matches to review" icon={<Sparkles size={24} />}>New roles show up after the next scan.</Empty>
        )}
      </section>

      <StepCards steps={[
        { icon: <Inbox size={18} />, tone: "violet", label: "To review", value: s.status.new ?? 0, href: "/jobs?status=new" },
        { icon: <Bookmark size={18} />, tone: "yellow", label: "Saved", value: s.status.saved ?? 0, href: "/tracker" },
        { icon: <Send size={18} />, tone: "dark", label: "Applied", value: s.status.applied ?? 0, href: "/tracker" },
        { icon: <MessagesSquare size={18} />, tone: "dark", label: "Interviewing", value: s.status.interview ?? 0, href: "/tracker" },
        { icon: <Trophy size={18} />, tone: "mint", label: "Offers", value: s.status.offer ?? 0, href: "/tracker" },
      ]} />

      {(upcoming ?? []).length > 0 && (
        <Panel className="p-4 md:p-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <p className="flex items-center gap-3 font-display text-[19px] leading-none"><IconDot lime className="h-10 w-10"><CalendarClock size={18} /></IconDot> Upcoming interviews</p>
            <ul className="flex flex-1 flex-col gap-2 md:flex-row md:justify-end">
              {upcoming!.map((iv) => (
                <li key={iv.id}>
                  <Link href={`/jobs/${iv.id}/interview`} className="glass-flat hover-lift flex items-center gap-3 rounded-2xl px-3 py-2">
                    <span className="min-w-0"><span className="block max-w-[260px] truncate text-sm font-semibold">{iv.title}{iv.company && `, ${iv.company}`}</span>
                      <span className="block text-xs text-muted">{dateTime(iv.interview_at as string)}</span></span>
                    <span className="flex items-center gap-1 rounded-full bg-[var(--lagoon)] px-2 py-1 text-xs font-semibold text-[var(--lagoon-ink)]"><Mic size={12} /> Practise</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </Panel>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel className="p-5 md:p-6">
          <PanelTitle aside={<Link href="/jobs?sort=score" className="text-sm font-semibold text-lagoon hover:underline">See all →</Link>}>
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
            <PanelTitle aside={<span className="text-xs font-medium text-faint">Last 14 days</span>}>New roles found</PanelTitle>
            <DayBars days={s.by_day} />
          </Panel>
          <Panel className="p-5 md:p-6">
            <PanelTitle>Where the roles are</PanelTitle>
            <Bars items={s.by_country.map((c) => ({ ...c, name: `${flagOf(c.name)} ${c.name}` }))} tone="var(--c-violet)" />
          </Panel>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel className="p-5 md:p-6">
          <PanelTitle>Match quality</PanelTitle>
          <ScoreBands bands={s.score_bands} />
        </Panel>
        <Panel className="p-5 md:p-6">
          <PanelTitle>Top sources</PanelTitle>
          <Bars items={s.by_source} tone="var(--c-orange)" />
        </Panel>
        <Panel className="p-5 md:p-6">
          <PanelTitle>Last scan</PanelTitle>
          <LastRun run={s.last_run} />
        </Panel>
      </div>
    </div>
  );
}

/** Reference-style week chart: rounded bars, today in lime. */
function WeekBars({ days }: { days: Stats["by_day"] }) {
  const max = Math.max(1, ...days.map((d) => d.n));
  return (
    <div className="mt-6 flex h-36 items-end justify-between gap-2" role="img" aria-label="New roles per day this week">
      {days.map((d, i) => {
        const today = i === days.length - 1;
        return (
          <div key={d.day} className="group flex h-full flex-1 flex-col items-center justify-end gap-2">
            <span className="text-[11px] font-semibold tabular text-muted opacity-0 transition-opacity group-hover:opacity-100">{d.n}</span>
            <div className={cn("w-2.5 rounded-full transition-[height] duration-700 sm:w-3", today ? "bg-[var(--c-yellow)]" : "bg-[var(--text)]")}
              style={{ height: `${Math.max(6, (d.n / max) * 100)}%`, opacity: today ? 1 : 0.85 }} />
            <span className={cn("text-[11px] font-medium", today ? "text-lagoon" : "text-faint")}>
              {new Date(d.day + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "narrow", timeZone: "UTC" })}
            </span>
          </div>
        );
      })}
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
              background: i === days.length - 1 ? "var(--c-pink)" : d.n ? "var(--c-violet)" : "var(--track)",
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
