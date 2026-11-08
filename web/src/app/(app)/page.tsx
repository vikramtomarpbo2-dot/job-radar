import Link from "next/link";
import { ArrowUpRight, MapPin, Building2, TriangleAlert, Sparkles, Clock, Inbox, Bookmark, Send, MessagesSquare, Trophy, CalendarClock, Mic } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { LIST_COLUMNS, type JobListItem, type Stats } from "@/lib/types";
import { Panel, PanelTitle, ScoreOrb, Chip, btn, Empty, PillButtonInner } from "@/components/ui";
import { StationScene } from "@/components/station-scene";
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
        <Header s={s} name={firstName} />
        <Empty title="No jobs yet">
          The first scan runs every morning at 8:00 Oman time. You can also start one from GitHub Actions.
        </Empty>
      </div>
    );
  }

  const orbitCards = jobs.slice(0, 4).filter((j) => j.ai_score != null).map((j) => ({
    title: j.title, city: [j.location.split(",")[0], j.country].filter(Boolean).join(", "), score: j.ai_score as number,
  }));

  return (
    <div className="space-y-8">
      <section className="relative grid items-center gap-2 lg:min-h-[520px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <StationScene cards={orbitCards}
          className="scene-fade pointer-events-none order-first -mx-4 h-[34vh] min-h-[240px] md:-mx-8 lg:absolute lg:right-[calc(50%-50vw)] lg:top-0 lg:bottom-[-20px] lg:left-[33%] lg:order-none lg:mx-0 lg:h-auto" />
        <div className="relative z-10 max-w-[620px] pb-2">
          <p className="reveal hero-text font-display text-[2.5rem] leading-[1] md:text-[3.6rem]" style={{ "--d": 1 } as React.CSSProperties}>
            {greeting()}{firstName ? <>, <span className="serif-italic">{firstName}</span></> : ""}.
          </p>
          <h1 className="reveal hero-text font-display mt-2 text-[3.3rem] leading-[0.98] md:text-[5rem]" style={{ "--d": 2 } as React.CSSProperties}>
            {s.new_today ? <><CountUp value={s.new_today} /> new roles <span className="serif-italic">today</span></>
              : <>Your search, <span className="serif-italic">at a glance</span></>}
          </h1>
          <p className="reveal mt-4 max-w-md text-[17px] font-light leading-relaxed text-muted" style={{ "--d": 3 } as React.CSSProperties}>
            {s.strong} strong matches out of {s.total} open roles{s.avg_score != null && <>, average match {s.avg_score}%</>}.
          </p>
          {best && (
            <Link href={`/jobs/${best.id}`} className={cn(btn.pill, "reveal mt-7")} style={{ "--d": 4 } as React.CSSProperties}>
              <PillButtonInner icon={<Sparkles size={18} />}>Open today&apos;s best match</PillButtonInner>
            </Link>
          )}
        </div>
      </section>

      <StepCards cycle steps={[
        { icon: <Inbox size={18} />, label: "To review", value: s.status.new ?? 0, href: "/jobs?status=new" },
        { icon: <Bookmark size={18} />, label: "Saved", value: s.status.saved ?? 0, href: "/tracker" },
        { icon: <Send size={18} />, label: "Applied", value: s.status.applied ?? 0, href: "/tracker" },
        { icon: <MessagesSquare size={18} />, label: "Interviewing", value: s.status.interview ?? 0, href: "/tracker" },
        { icon: <Trophy size={18} />, label: "Offers", value: s.status.offer ?? 0, href: "/tracker" },
      ]} />

      {(upcoming ?? []).length > 0 && (
        <Panel className="p-4 md:p-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <p className="flex items-center gap-2 font-display text-[24px] leading-none"><CalendarClock size={20} className="text-lagoon" /> Upcoming interviews</p>
            <ul className="flex flex-1 flex-col gap-2 md:flex-row md:justify-end">
              {upcoming!.map((iv) => (
                <li key={iv.id}>
                  <Link href={`/jobs/${iv.id}/interview`} className="glass-flat hover-lift flex items-center gap-3 rounded-2xl px-3 py-2">
                    <span className="min-w-0"><span className="block max-w-[260px] truncate text-sm font-medium">{iv.title}{iv.company && `, ${iv.company}`}</span>
                      <span className="block text-xs text-muted">{dateTime(iv.interview_at as string)}</span></span>
                    <span className="flex items-center gap-1 text-xs text-lagoon"><Mic size={13} /> Practise</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </Panel>
      )}

      {best && (
        <Panel strong className="reveal relative overflow-hidden p-6 md:p-8">
          <div className="flex flex-col gap-6 md:flex-row md:items-center">
            <ScoreOrb score={best.ai_score} size={132} label />
            <div className="min-w-0 flex-1">
              <p className="text-sm text-muted">Today&apos;s best match</p>
              <h2 className="mt-1 font-display text-[2.1rem] leading-[1.05] md:text-[2.6rem]">{best.title}</h2>
              <div className="mt-3 flex flex-wrap gap-2">
                {best.company && <Chip><Building2 size={13} />{best.company}</Chip>}
                {best.location && <Chip><MapPin size={13} />{flagOf(best.country)} {best.location}</Chip>}
                <Chip tone="lagoon">{scoreWord(best.ai_score)}</Chip>
              </div>
              {best.ai_reason && <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-muted">{best.ai_reason}</p>}
            </div>
            <div className="flex gap-2 md:flex-col">
              <Link href={`/jobs/${best.id}`} className={cn(btn.base, btn.primary)}>
                <Sparkles size={16} /> Open apply kit
              </Link>
              {best.url && (
                <a href={best.url} target="_blank" rel="noreferrer" className={cn(btn.base, btn.ghost)}>
                  View posting <ArrowUpRight size={16} />
                </a>
              )}
            </div>
          </div>
        </Panel>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel className="p-5 md:p-6">
          <PanelTitle aside={<Link href="/jobs?sort=score" className="text-sm text-lagoon hover:underline">See all</Link>}>
            Up next for review
          </PanelTitle>
          <ul className="flex flex-col gap-2">
            {rest.map((j, i) => (
              <li key={j.id} className="reveal" style={{ "--d": 6 + i } as React.CSSProperties}>
                <Link href={`/jobs/${j.id}`} className="glass-flat hover-lift flex items-center gap-4 rounded-2xl p-3 pr-4">
                  <ScoreOrb score={j.ai_score} size={48} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{j.title}</p>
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
            <PanelTitle aside={<span className="text-xs text-faint">Last 14 days</span>}>New roles found</PanelTitle>
            <DayBars days={s.by_day} />
          </Panel>
          <Panel className="p-5 md:p-6">
            <PanelTitle>Where the roles are</PanelTitle>
            <Bars items={s.by_country.map((c) => ({ ...c, name: `${flagOf(c.name)} ${c.name}` }))} tone="var(--lagoon)" />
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
          <Bars items={s.by_source} tone="var(--amber)" />
        </Panel>
        <Panel className="p-5 md:p-6">
          <PanelTitle>Last scan</PanelTitle>
          <LastRun run={s.last_run} />
        </Panel>
      </div>
    </div>
  );
}

function Header({ s, name }: { s: Stats | null; name: string }) {
  return (
    <header className="px-1 pt-2">
      <p className="text-muted">{greeting()}{name ? `, ${name}` : ""}</p>
      <h1 className="hero-text mt-1 font-display text-[3rem] leading-[1] md:text-6xl">
        {s?.new_today ? `${s.new_today} new roles today` : "Your job search at a glance"}
      </h1>
      {s && s.total > 0 && (
        <p className="mt-2 text-muted">
          {s.strong} strong matches out of {s.total} open roles
          {s.avg_score != null && <>, average match {s.avg_score}%</>}
        </p>
      )}
    </header>
  );
}

function DayBars({ days }: { days: Stats["by_day"] }) {
  const max = Math.max(1, ...days.map((d) => d.n));
  return (
    <div className="flex h-36 items-end gap-1.5" role="img" aria-label="New roles per day over the last 14 days">
      {days.map((d, i) => (
        <div key={d.day} className="group relative flex h-full flex-1 flex-col justify-end">
          <div className="rounded-full transition-[height]"
            style={{
              height: `${Math.max(4, (d.n / max) * 100)}%`,
              background: i === days.length - 1 ? "var(--lagoon)" : "color-mix(in srgb, var(--lagoon) 35%, transparent)",
            }} />
          <span className="pointer-events-none absolute -top-7 left-1/2 hidden -translate-x-1/2 whitespace-nowrap rounded-lg bg-[var(--glass-strong)] px-2 py-1 text-[11px] group-hover:block">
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
          <div className="mb-1 flex justify-between text-sm"><span className="truncate">{it.name}</span><span className="tabular text-muted">{it.n}</span></div>
          <div className="h-2 rounded-full bg-[var(--track)]">
            <div className="h-2 rounded-full" style={{ width: `${(it.n / max) * 100}%`, background: tone }} />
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
      <div className="flex h-3 overflow-hidden rounded-full bg-[var(--track)]">
        {rows.map((r) => r.n > 0 && <div key={r.label} style={{ width: `${(r.n / total) * 100}%`, background: r.tone }} />)}
      </div>
      <ul className="mt-4 flex flex-col gap-2 text-sm">
        {rows.map((r) => (
          <li key={r.label}>
            <Link href={r.href} className="flex items-center gap-2 hover:text-ink">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: r.tone }} />
              <span className="flex-1 text-muted">{r.label}</span>
              <span className="tabular">{r.n}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LastRun({ run }: { run: Stats["last_run"] }) {
  if (!run) return <p className="text-sm text-muted">No scan recorded yet. The next one runs at 8:00 Oman time.</p>;
  return (
    <div className="text-sm">
      <p className="flex items-center gap-2 text-muted"><Clock size={15} /> {timeAgo(run.started_at)}</p>
      <dl className="mt-3 grid grid-cols-3 gap-2">
        <div><dt className="text-faint">Fetched</dt><dd className="font-display text-[28px] leading-tight tabular">{run.fetched}</dd></div>
        <div><dt className="text-faint">Matched</dt><dd className="font-display text-[28px] leading-tight tabular">{run.matched}</dd></div>
        <div><dt className="text-faint">New</dt><dd className="font-display text-[28px] leading-tight tabular">{run.new_jobs}</dd></div>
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
