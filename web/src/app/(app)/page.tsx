import Link from "next/link";
import { ArrowUpRight, MapPin, Building2, TriangleAlert, Sparkles, Clock } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { LIST_COLUMNS, type JobListItem, type Stats } from "@/lib/types";
import { Panel, PanelTitle, ScoreOrb, Chip, btn, Empty } from "@/components/ui";
import { cn, flagOf, greeting, scoreTone, scoreWord, shortDate, timeAgo } from "@/lib/format";

export const metadata = { title: "Dashboard" };

export default async function Dashboard() {
  const supabase = await createClient();
  const [{ data: stats }, { data: top }, { data: prof }] = await Promise.all([
    supabase.rpc("dashboard_stats"),
    supabase.from("jobs").select(LIST_COLUMNS + ",ai_reason")
      .in("status", ["new", "saved"]).eq("nationality_restricted", false)
      .order("ai_score", { ascending: false, nullsFirst: false }).order("keyword_score", { ascending: false })
      .limit(7),
    supabase.from("profile").select("full_name").eq("id", 1).maybeSingle(),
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

  return (
    <div className="space-y-6">
      <Header s={s} name={firstName} />

      {best && (
        <Panel strong className="relative overflow-hidden p-6 md:p-8">
          <div className="flex flex-col gap-6 md:flex-row md:items-center">
            <ScoreOrb score={best.ai_score} size={132} label />
            <div className="min-w-0 flex-1">
              <p className="text-sm text-muted">Today&apos;s best match</p>
              <h2 className="mt-1 font-display text-2xl font-semibold leading-tight tracking-tight md:text-[2rem]">{best.title}</h2>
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

      <PipelineStrip s={s} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel className="p-5 md:p-6">
          <PanelTitle aside={<Link href="/jobs?sort=score" className="text-sm text-lagoon hover:underline">See all</Link>}>
            Up next for review
          </PanelTitle>
          <ul className="flex flex-col gap-2">
            {rest.map((j) => (
              <li key={j.id}>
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
      <h1 className="mt-1 font-display text-[2.1rem] font-semibold leading-[1.05] tracking-tight md:text-5xl">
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

function PipelineStrip({ s }: { s: Stats }) {
  const steps = [
    { key: "new", label: "To review", href: "/jobs?status=new" },
    { key: "saved", label: "Saved", href: "/tracker" },
    { key: "applied", label: "Applied", href: "/tracker" },
    { key: "interview", label: "Interviewing", href: "/tracker" },
    { key: "offer", label: "Offers", href: "/tracker" },
  ] as const;
  return (
    <nav aria-label="Pipeline" className="glass grid grid-cols-2 overflow-hidden rounded-[28px] sm:grid-cols-5">
      {steps.map((st, i) => (
        <Link key={st.key} href={st.href}
          className={cn("hover-lift border-stroke px-5 py-4", i > 0 && "sm:border-l", i % 2 === 1 && "border-l sm:border-l", i >= 2 && "border-t sm:border-t-0")}>
          <span className="block font-display text-3xl font-semibold tabular"
            style={{ color: st.key === "offer" && (s.status.offer ?? 0) > 0 ? "var(--amber)" : undefined }}>
            {s.status[st.key] ?? 0}
          </span>
          <span className="text-sm text-muted">{st.label}</span>
        </Link>
      ))}
    </nav>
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
        <div><dt className="text-faint">Fetched</dt><dd className="font-display text-xl tabular">{run.fetched}</dd></div>
        <div><dt className="text-faint">Matched</dt><dd className="font-display text-xl tabular">{run.matched}</dd></div>
        <div><dt className="text-faint">New</dt><dd className="font-display text-xl tabular">{run.new_jobs}</dd></div>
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
