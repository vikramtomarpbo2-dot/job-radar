import Link from "next/link";
import { Building2, CalendarClock, Gauge, Hourglass, Send, ArrowUpRight, Check } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { aiConfigured } from "@/lib/gemini";
import { Panel, PanelTitle, Chip, PageHeader } from "@/components/ui";
import { cn, flagOf, scoreTone, shortDate } from "@/lib/format";
import { parsePay, fmtRange, median, type Pay } from "@/lib/salary";
import { topGaps } from "@/lib/insights";
import type { SkillPlan } from "@/app/api/ai/skills/route";
import { SalaryButton, PlanButton } from "./insight-actions";

export const metadata = { title: "Insights" };

type Row = { name: string; found: number; applied: number; interviews: number; avg_score: number | null };
type Analytics = {
  funnel: { found: number; shortlisted: number; applied: number; interview: number; offer: number };
  by_source: Row[]; by_country: Row[]; weekly: { week: string; found: number; applied: number }[];
  avg_score_all: number | null; avg_score_applied: number | null; days_to_interview: number | null;
  upcoming_interviews: { id: string; title: string; company: string; at: string }[];
};
type SalaryJob = { id: string; title: string; company: string; country: string; salary: string; ai_salary: string | null; ai_score: number | null; missing_skills: string[] };

export default async function InsightsPage() {
  const supabase = await createClient();
  const [{ data: a }, { data: jobRows }, { data: ins }] = await Promise.all([
    supabase.rpc("analytics_stats"),
    supabase.from("jobs").select("id,title,company,country,salary,ai_salary,ai_score,missing_skills").neq("status", "hidden").limit(2000),
    supabase.from("insights").select("skill_plan,updated_at").eq("id", 1).maybeSingle(),
  ]);
  const s = a as Analytics;
  const jobs = (jobRows ?? []) as SalaryJob[];
  const f = s.funnel;
  const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);

  // salary
  const paid = jobs.map((j) => ({ j, pay: parsePay(j.salary || j.ai_salary, j.country), est: !j.salary })).filter((x) => x.pay) as
    { j: SalaryJob; pay: Pay; est: boolean }[];
  const byCur = new Map<string, Pay[]>();
  for (const p of paid) byCur.set(p.pay.currency, [...(byCur.get(p.pay.currency) ?? []), p.pay]);
  const curRows = [...byCur.entries()].map(([cur, ps]) => ({ cur, n: ps.length, low: median(ps.map((p) => p.low)), high: median(ps.map((p) => p.high)),
    omr: median(ps.map((p) => p.monthlyOmr)) })).sort((x, y) => y.n - x.n);
  const bestPaid = paid.filter((p) => (p.j.ai_score ?? 0) >= 50).sort((x, y) => y.pay.monthlyOmr - x.pay.monthlyOmr).slice(0, 6);
  const noSalary = jobs.filter((j) => !j.salary && !j.ai_salary).length;

  const gaps = topGaps(jobs.filter((j) => (j.ai_score ?? 0) >= 50), 10);
  const plan = ins?.skill_plan as SkillPlan | null;

  const stages = [
    { label: "Found", n: f.found }, { label: "Shortlisted", n: f.shortlisted },
    { label: "Applied", n: f.applied }, { label: "Interview", n: f.interview }, { label: "Offer", n: f.offer },
  ];
  const lastWeek = s.weekly.at(-1);

  return (
    <div className="space-y-6">
      <PageHeader emoji="📊" tone="sky" title="Insights"
        sub="How your search is going, what the market pays, and the skills that would open more doors." />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi tile="tile-sky" icon={<Send size={17} />} label="Applied this week" value={lastWeek?.applied ?? 0} sub={`${lastWeek?.found ?? 0} roles found`} />
        <Kpi tile="tile-yellow" icon={<Gauge size={17} />} label="Avg match, applied" value={s.avg_score_applied != null ? `${s.avg_score_applied}%` : "–"} sub={`All roles ${s.avg_score_all ?? "–"}%`} />
        <Kpi tile="tile-mint" icon={<CalendarClock size={17} />} label="Interview rate" value={`${pct(f.interview, f.applied)}%`} sub="of applications" />
        <Kpi tile="tile-pink" icon={<Hourglass size={17} />} label="Days to interview" value={s.days_to_interview ?? "–"} sub="median, applied → interview" />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Panel strong className="p-5 md:p-6">
          <PanelTitle emoji="🌪️">Your funnel</PanelTitle>
          <ul className="space-y-3">
            {stages.map((st, i) => (
              <li key={st.label}>
                <div className="mb-1 flex items-baseline justify-between text-sm">
                  <span className="font-semibold">{st.label}</span>
                  <span className="tabular text-muted">{st.n}{i > 0 && <span className="ml-2 text-faint">{pct(st.n, stages[i - 1].n)}% of {stages[i - 1].label.toLowerCase()}</span>}</span>
                </div>
                <div className="h-4 overflow-hidden rounded-full border-[1.5px] border-[var(--edge)] bg-[var(--track)]">
                  <div className="h-full rounded-full border-r-[1.5px] border-[var(--edge)]" style={{ width: `${Math.max(st.n ? 3 : 0, pct(st.n, stages[0].n))}%`,
                    background: FUNNEL[i] }} />
                </div>
              </li>
            ))}
          </ul>
          {f.applied === 0 && <p className="mt-4 text-sm text-muted">Mark jobs as applied (in the app or with the Telegram buttons) and this fills in.</p>}
        </Panel>

        <Panel className="p-5 md:p-6">
          <PanelTitle emoji="📅" aside={<span className="flex gap-3 text-xs font-medium text-muted"><Legend c="var(--c-violet)" l="Found" /><Legend c="var(--c-yellow)" l="Applied" /></span>}>Last 8 weeks</PanelTitle>
          <Weekly weeks={s.weekly} />
        </Panel>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel className="p-5 md:p-6">
          <PanelTitle emoji="🛰️">Where your matches come from</PanelTitle>
          <SourceTable rows={s.by_source} />
        </Panel>
        <Panel className="p-5 md:p-6">
          <PanelTitle emoji="🌍">By country</PanelTitle>
          <SourceTable rows={s.by_country.map((r) => ({ ...r, name: `${flagOf(r.name)} ${r.name}` }))} />
          {s.upcoming_interviews.length > 0 && (
            <div className="mt-6">
              <p className="mb-2 text-sm text-muted">Upcoming interviews</p>
              <ul className="space-y-2">
                {s.upcoming_interviews.map((iv) => (
                  <li key={iv.id}><Link href={`/jobs/${iv.id}`} className="glass-flat hover-lift flex items-center gap-3 rounded-2xl px-3 py-2.5">
                    <span aria-hidden="true">🗓️</span><span className="min-w-0 flex-1 truncate">{iv.title}{iv.company && `, ${iv.company}`}</span>
                    <span className="text-sm text-muted">{shortDate(iv.at)}</span></Link></li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      </div>

      <Panel strong className="p-5 md:p-6">
        <PanelTitle emoji="💰" aside={noSalary > 0 ? <SalaryButton missing={noSalary} aiReady={aiConfigured()} /> : null}>What the market pays</PanelTitle>
        {!paid.length ? (
          <p className="text-muted">No pay data yet. Most postings hide salary, so let the AI estimate it from the role, level and city.</p>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
            <div>
              <p className="mb-3 text-sm text-muted">Median for your matches, per currency</p>
              <ul className="space-y-2">
                {curRows.map((r) => (
                  <li key={r.cur} className="glass-flat flex items-center gap-3 rounded-2xl px-4 py-3">
                    <span className="w-12 font-semibold">{r.cur}</span>
                    <span className="flex-1 font-display text-[22px] leading-none tabular">{fmtRange(r.low, r.high, r.cur)}</span>
                    <span className="text-right text-xs text-faint">{r.n} role{r.n === 1 ? "" : "s"}{r.cur !== "OMR" && <><br />≈ OMR {Math.round(r.omr).toLocaleString("en-US")}/mo</>}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-faint">Estimates marked by the AI are approximate. Currency conversion uses rough fixed rates.</p>
            </div>
            <div>
              <p className="mb-3 text-sm text-muted">Best-paying roles that fit you (match 50+)</p>
              <ul className="space-y-2">
                {bestPaid.map(({ j, pay, est }) => (
                  <li key={j.id}><Link href={`/jobs/${j.id}`} className="glass-flat hover-lift flex items-center gap-3 rounded-2xl px-3 py-2.5">
                    <span className="tabular w-9 shrink-0 text-center font-semibold" style={{ color: scoreTone(j.ai_score) }}>{j.ai_score}</span>
                    <span className="min-w-0 flex-1"><span className="block truncate">{j.title}</span>
                      <span className="block truncate text-sm text-muted"><Building2 size={12} className="mr-1 inline" />{j.company || "Company not listed"}</span></span>
                    <span className="text-right text-sm">{fmtRange(pay.low, pay.high, pay.currency)}{est && <span className="block text-xs text-faint">AI estimate</span>}</span>
                  </Link></li>
                ))}
                {!bestPaid.length && <p className="text-sm text-muted">No scored matches with pay data yet.</p>}
              </ul>
            </div>
          </div>
        )}
      </Panel>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        <Panel className="p-5 md:p-6">
          <PanelTitle emoji="🧩">Skills employers ask for</PanelTitle>
          {gaps.length ? (
            <ul className="space-y-3">
              {gaps.map((g) => (
                <li key={g.name}>
                  <div className="mb-1 flex justify-between gap-3 text-sm"><span className="truncate">{g.name}</span><span className="tabular text-muted">{g.n} job{g.n === 1 ? "" : "s"}</span></div>
                  <div className="h-3 overflow-hidden rounded-full border-[1.5px] border-[var(--edge)] bg-[var(--track)]"><div className="h-full rounded-full border-r-[1.5px] border-[var(--edge)] bg-[var(--c-orange)]" style={{ width: `${(g.n / gaps[0].n) * 100}%` }} /></div>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">Gaps show up once jobs are scored against your CV.</p>}
          <p className="mt-4 text-xs text-faint">Requirements your CV doesn&apos;t show, across roles where you match 50% or more.</p>
        </Panel>

        <Panel strong className="p-5 md:p-6">
          <PanelTitle emoji="🎓" aside={gaps.length > 0 ? <PlanButton has={Boolean(plan)} aiReady={aiConfigured()} /> : null}>Your learning plan</PanelTitle>
          {!plan ? (
            <p className="text-muted">A 6-week plan that closes the gaps that cost you the most interviews, with free courses and a project or certificate to prove each skill.</p>
          ) : (
            <div>
              {plan.headline && <p className="font-display text-[22px] leading-snug">{plan.headline}</p>}
              <div className="mt-4 grid gap-3 md:grid-cols-2">
                {plan.skills.map((sk) => (
                  <div key={sk.skill} className="glass-flat rounded-2xl p-4">
                    <div className="flex items-start justify-between gap-2"><p className="font-medium">{sk.skill}</p><Chip>{sk.weeks} wk</Chip></div>
                    <p className="mt-1 text-sm text-muted">{sk.why}</p>
                    <ul className="mt-2 space-y-1 text-sm">{sk.steps.map((st) => <li key={st} className="flex gap-2"><Check size={15} className="mt-0.5 shrink-0 text-good" />{st}</li>)}</ul>
                    {sk.resources.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {sk.resources.map((r) => (
                          <a key={r.name} href={`https://www.google.com/search?q=${encodeURIComponent(`${r.name} ${r.provider}`)}`} target="_blank" rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-full border border-[var(--stroke)] bg-[var(--glass)] px-2.5 py-1 text-xs hover:text-ink">
                            {r.name}{r.provider && <span className="text-faint">· {r.provider}</span>}{r.free && <span className="font-semibold text-good">free</span>}<ArrowUpRight size={11} />
                          </a>
                        ))}
                      </div>
                    )}
                    {sk.proof && <p className="mt-2 text-xs text-muted"><span className="text-ink">Show it:</span> {sk.proof}</p>}
                  </div>
                ))}
              </div>
              {plan.schedule.length > 0 && (
                <ol className="mt-5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {plan.schedule.map((w) => (
                    <li key={w.week} className="rounded-2xl border border-[var(--stroke)] p-3">
                      <p className="text-xs text-faint">Week {w.week}</p><p className="font-medium">{w.focus}</p>
                      <ul className="mt-1 list-disc pl-4 text-sm text-muted">{w.tasks.map((t) => <li key={t}>{t}</li>)}</ul>
                    </li>
                  ))}
                </ol>
              )}
              {ins?.updated_at && <p className="mt-3 text-xs text-faint">Built {shortDate(ins.updated_at)}.</p>}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}

const FUNNEL = ["var(--c-violet)", "var(--c-pink)", "var(--c-orange)", "var(--c-yellow)", "var(--c-mint)"];

function Kpi({ icon, label, value, sub, tile }: { icon: React.ReactNode; label: string; value: React.ReactNode; sub: string; tile: string }) {
  return (
    <div className={cn("tile reveal rounded-[24px] p-4 md:p-5", tile)}>
      <p className="flex items-center gap-2 text-sm font-bold"><span className="grid h-7 w-7 place-items-center rounded-full border-[1.5px] border-[var(--c-ink)] bg-white">{icon}</span>{label}</p>
      <p className="mt-3 font-display text-[42px] leading-none tabular">{value}</p>
      <p className="muted-ink mt-1 text-xs font-medium">{sub}</p>
    </div>
  );
}

function Legend({ c, l }: { c: string; l: string }) {
  return <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full border-[1.5px] border-[var(--edge)]" style={{ background: c }} />{l}</span>;
}

function Weekly({ weeks }: { weeks: Analytics["weekly"] }) {
  const max = Math.max(1, ...weeks.map((w) => Math.max(w.found, w.applied)));
  return (
    <div className="flex h-48 items-end gap-2" role="img" aria-label="Roles found and applications per week">
      {weeks.map((w) => (
        <div key={w.week} className="group relative flex h-full flex-1 flex-col items-center justify-end gap-2">
          <div className="flex h-full w-full items-end justify-center gap-1">
            <div className="w-1/2 max-w-5 rounded-t-[6px] rounded-b-[2px] border-[1.5px] border-[var(--edge)] bg-[var(--c-violet)]" style={{ height: `${Math.max(3, (w.found / max) * 100)}%`, opacity: w.found ? 1 : 0.3 }} />
            <div className="w-1/2 max-w-5 rounded-t-[6px] rounded-b-[2px] border-[1.5px] border-[var(--edge)] bg-[var(--c-yellow)]" style={{ height: `${Math.max(3, (w.applied / max) * 100)}%`, opacity: w.applied ? 1 : 0.3 }} />
          </div>
          <span className="text-[10px] text-faint">{shortDate(w.week)}</span>
          <span className="pointer-events-none absolute -top-8 left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded-lg border-[1.5px] border-[var(--edge)] bg-surface px-2 py-1 text-[11px] font-semibold group-hover:block">
            {w.found} found · {w.applied} applied
          </span>
        </div>
      ))}
    </div>
  );
}

function SourceTable({ rows }: { rows: Row[] }) {
  if (!rows.length) return <p className="text-sm text-muted">No data yet.</p>;
  return (
    <div className="overflow-x-auto scroll-thin">
      <table className="w-full min-w-[360px] text-sm">
        <thead><tr className="text-left text-faint">
          <th className="pb-2 font-normal">Source</th><th className="pb-2 text-right font-normal">Found</th>
          <th className="pb-2 text-right font-normal">Applied</th><th className="pb-2 text-right font-normal">Interviews</th><th className="pb-2 text-right font-normal">Avg match</th>
        </tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className="border-t border-[var(--stroke)]">
              <td className="max-w-[160px] truncate py-2.5">{r.name}</td>
              <td className="py-2.5 text-right tabular">{r.found}</td>
              <td className="py-2.5 text-right tabular">{r.applied}</td>
              <td className="py-2.5 text-right tabular">{r.interviews}</td>
              <td className={cn("py-2.5 text-right tabular font-medium")} style={{ color: scoreTone(r.avg_score) }}>{r.avg_score ?? "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
