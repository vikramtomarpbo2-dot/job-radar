import Link from "next/link";
import { Gauge, Globe, Network, Search, Database, BriefcaseBusiness, Coins, Mail, Building2, Sparkles, AtSign, Send, Timer, TriangleAlert, Settings2, MessageCircle } from "lucide-react";
import { createClient } from "@/lib/db/server";
import type { SearchConfig } from "@/lib/types";
import { PageHeader, Panel, PanelTitle, btn } from "@/components/ui";
import { cn, timeAgo } from "@/lib/format";
import { coverage, type UniversalSearch } from "@/lib/search";

export const metadata = { title: "Usage & limits" };

type Row = { day: string; source: string; calls: number; results: number; errors: number; amount: number;
  quota_remaining: number | null; quota_limit: number | null; quota_unit: string | null; updated_at: string };

/** count: which number says what it gave ("results" = jobs unless named otherwise); gives: its name. */
type Def = { key: string; name: string; via: string; icon: React.ReactNode; kind: "quota" | "daily" | "free" | "money" | "store";
  dailyLimit?: number; note?: string; planKey?: "jsearch" | "jobspy" | "naukri" | "adzuna"; unit?: string; group?: "work";
  count?: "calls" | "results" | "amount"; gives?: string };

const DEFS: Def[] = [
  { key: "jsearch", name: "Google Jobs", via: "JSearch on RapidAPI", icon: <Globe size={18} />, kind: "quota", planKey: "jsearch", unit: "requests",
    note: "RapidAPI reports what's left on your plan after each search." },
  { key: "linkedin", name: "LinkedIn", via: "Public search · free", icon: <Network size={18} />, kind: "free", planKey: "jobspy", unit: "searches" },
  { key: "indeed", name: "Indeed", via: "Public search · free", icon: <Search size={18} />, kind: "free", planKey: "jobspy", unit: "searches" },
  { key: "glassdoor", name: "Glassdoor", via: "Public search · free", icon: <Search size={18} />, kind: "free", unit: "searches" },
  { key: "bayt", name: "Bayt", via: "Public search · free", icon: <Search size={18} />, kind: "free", unit: "searches" },
  { key: "naukri", name: "Naukri", via: "Apify · $0.0008 per job", icon: <BriefcaseBusiness size={18} />, kind: "money", planKey: "naukri", unit: "searches",
    note: "Pauses itself at 90% of the monthly Apify credit." },
  { key: "naukri_free", name: "Naukri (free)", via: "Public search · free", icon: <BriefcaseBusiness size={18} />, kind: "free", planKey: "jobspy", unit: "searches",
    note: "India only. Searched alongside LinkedIn and Indeed." },
  { key: "foundit", name: "Foundit", via: "Public search · free", icon: <Search size={18} />, kind: "free", unit: "pages", note: "Formerly Monster India." },
  { key: "shine", name: "Shine", via: "Public search · free", icon: <Search size={18} />, kind: "free", unit: "pages" },
  { key: "apna", name: "Apna", via: "Public search · free", icon: <Search size={18} />, kind: "free", unit: "pages" },
  { key: "internshala", name: "Internshala", via: "Public search · free", icon: <Search size={18} />, kind: "free", unit: "pages" },
  { key: "iimjobs", name: "iimjobs", via: "Public search · free", icon: <Search size={18} />, kind: "free", unit: "pages" },
  { key: "hirist", name: "hirist", via: "Public search · free", icon: <Search size={18} />, kind: "free", unit: "pages" },
  { key: "himalayas", name: "Himalayas", via: "Public API · free", icon: <Search size={18} />, kind: "free", unit: "pages" },
  { key: "amazon", name: "Amazon", via: "Its own job site · free", icon: <Building2 size={18} />, kind: "free", unit: "pages" },
  { key: "careers", name: "Company career sites", via: "About 700 employers · free", icon: <Building2 size={18} />, kind: "free", unit: "employers",
    note: "Each employer's own job site is read once a day." },
  { key: "database_hours", name: "Database time", via: "Your AWS Amplify plan", icon: <Timer size={18} />, kind: "store", unit: "hours",
    note: "Counted from the length of the scans, so it is approximate. AWS pauses the free database, and the app with it, when a month's 100 hours are used. Scans thin out by themselves before that." },
  { key: "database", name: "Database storage", via: "PostgreSQL on your AWS", icon: <Database size={18} />, kind: "store", unit: "MB",
    note: "Postings nobody acted on leave the list after three weeks and go after five. What you saved or applied to stays." },
  { key: "adzuna", name: "Adzuna", via: "Adzuna API · India", icon: <Coins size={18} />, kind: "daily", dailyLimit: 250, planKey: "adzuna", unit: "calls" },
  { key: "gmail_alerts", name: "Job-alert emails", via: "Your Gmail · free", icon: <Mail size={18} />, kind: "free", unit: "scans" },
  { key: "watchlist", name: "Company watchlist", via: "Career pages · free", icon: <Building2 size={18} />, kind: "free", unit: "checks" },
  { key: "bedrock", name: "AI on your AWS", via: "gpt-oss-120b · Amazon Bedrock", icon: <Sparkles size={18} />, kind: "free", unit: "calls", group: "work", count: "calls", gives: "answers",
    note: "First choice for scoring and writing, paid from your AWS credit. Starts by itself once AWS opens Bedrock for the account." },
  { key: "gemini", name: "AI scoring", via: "Google Gemini · free tier", icon: <Sparkles size={18} />, kind: "free", unit: "calls", group: "work", count: "calls", gives: "answers",
    note: "Scores jobs, and backs up Groq. Google doesn't report the free quota left; if it runs out, errors show here." },
  { key: "gemma", name: "AI scoring, more of it", via: "Gemma 4 · Google free tier", icon: <Sparkles size={18} />, kind: "free", unit: "calls", group: "work", count: "calls", gives: "answers",
    note: "Google's open models on the same key: up to 14,400 answers a day on each of two. Shares every scan with Gemini." },
  { key: "groq", name: "AI writing", via: "gpt-oss-120b · Groq free tier", icon: <Sparkles size={18} />, kind: "free", unit: "calls", group: "work", count: "calls", gives: "answers",
    note: "Writes CVs, emails and replies, and backs up Gemini. About 100 answers a day for each model." },
  { key: "ovh", name: "Backup AI in Europe", via: "OVHcloud · free, no account", icon: <Sparkles size={18} />, kind: "free", unit: "calls", group: "work", count: "calls", gives: "answers",
    note: "Two answers a minute on each model. Keeps nothing it reads." },
  { key: "cloudflare", name: "Backup AI", via: "Cloudflare Workers AI · free tier", icon: <Sparkles size={18} />, kind: "free", unit: "calls", group: "work", count: "calls", gives: "answers",
    note: "About 85 batches of scores a day. Doesn't train on what it reads." },
  { key: "openrouter", name: "Backup AI", via: "OpenRouter · free models", icon: <Sparkles size={18} />, kind: "free", unit: "calls", group: "work", count: "calls", gives: "answers",
    note: "50 answers a day." },
  { key: "company_site", name: "Recruiter emails", via: "Company websites · free", icon: <AtSign size={18} />, kind: "free", unit: "websites", group: "work", gives: "found",
    note: "Reads companies' own contact and careers pages for a hiring address." },
  { key: "hunter", name: "Email finder", via: "Hunter.io", icon: <AtSign size={18} />, kind: "quota", unit: "searches", gives: "emails" },
  { key: "serper", name: "LinkedIn HR posts & programmes", via: "Serper (Google search)", icon: <Search size={18} />, kind: "free", unit: "searches",
    note: "About 130 searches a day, also for company websites: 2,500 free, then about $1 per 1,000. Add SERPER_API_KEY in GitHub secrets to turn it on." },
  { key: "gmail_send", name: "Emails sent", via: "Your Gmail", icon: <Send size={18} />, kind: "quota", unit: "emails", count: "calls", gives: "sent",
    note: "Applications, follow-ups and answers together, 400 in 24 hours. Gmail blocks a free mailbox for a day at 500." },
  { key: "wati", name: "WhatsApp alerts", via: "Your AWS · free", icon: <MessageCircle size={18} />, kind: "free", unit: "messages", group: "work", count: "amount", gives: "sent",
    note: "Hourly job alerts, recruiters' numbers, the 8 AM summary and replies." },
  { key: "whatsapp", name: "WhatsApp phone bot", via: "Your spare phone · free", icon: <MessageCircle size={18} />, kind: "free", unit: "messages", group: "work", count: "calls", gives: "sent" },
  { key: "scan_time", name: "Scan time", via: "Your AWS · ECS Fargate", icon: <Timer size={18} />, kind: "free", unit: "scans", group: "work", count: "amount", gives: "minutes",
    note: "Scans start at :05 past the hour, with five hours of rest at night. Paid from your AWS credit, by the minute." },
];

const omanDay = (offset = 0) => new Date(Date.now() + 4 * 3600e3 - offset * 86400e3).toISOString().slice(0, 10);
/** Not a source of jobs, or not a call to anyone. */
const NOT_JOBS = ["bedrock", "gemini", "gemma", "groq", "ovh", "cloudflare", "openrouter", "company_site", "serper", "hunter", "gmail_send", "github_actions", "scan_time", "database", "database_hours", "gmail_alerts", "whatsapp", "wati"];
const fmt = (n: number, d = 0) => n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });

export default async function UsagePage() {
  const supabase = await createClient();
  const [{ data }, { data: st }] = await Promise.all([
    supabase.from("api_usage").select("*").gte("day", omanDay(35)).order("day"),
    supabase.from("settings").select("config").eq("id", 1).maybeSingle(),
  ]);
  const rows = (data ?? []) as Row[];
  const cfg = (st?.config ?? {}) as SearchConfig;
  const search = cfg.search as UniversalSearch | undefined;
  const cov = search ? coverage(search, cfg, Boolean(cfg.scale?.enabled)) : null;
  const today = omanDay();
  const month = today.slice(0, 7);
  const week = Array.from({ length: 7 }, (_, i) => omanDay(6 - i));
  const by = (src: string) => rows.filter((r) => r.source === src);
  const todayRows = rows.filter((r) => r.day === today);
  const last = rows.reduce((m, r) => (r.updated_at > m ? r.updated_at : m), "");

  const sum = (rs: Row[], k: "calls" | "results" | "errors" | "amount") => rs.reduce((a, r) => a + Number(r[k] || 0), 0);
  const cards = DEFS.map((d) => {
    const rs = by(d.key);
    const t = rs.find((r) => r.day === today);
    const q = [...rs].reverse().find((r) => r.quota_limit != null);
    const monthRows = rs.filter((r) => r.day.startsWith(month));
    let used = 0, limit = 0, left: number | null = null, period = "", leftLabel = "";
    if ((d.kind === "quota" || d.kind === "store") && q) {
      limit = Number(q.quota_limit); left = Number(q.quota_remaining); used = limit - left; period = (q.quota_unit ?? "").split("/")[1] ?? "month";
      leftLabel = d.unit === "MB" ? `${fmt(used)} MB used of ${fmt(limit)} MB`
        : d.kind === "store" ? `${fmt(left)} of ${fmt(limit)} ${d.unit} left this month`
        : period === "24 h" ? `${fmt(left)} of ${fmt(limit)} ${d.unit} left for the next hours` : `${fmt(left)} ${d.unit} left this ${period}`;
    } else if (d.kind === "money" && q) {
      limit = Number(q.quota_limit); left = Number(q.quota_remaining); used = limit - left; period = "month";
      leftLabel = `$${fmt(left, 2)} of $${fmt(limit, 2)} credit left`;
    } else if (d.kind === "daily" && d.dailyLimit) {
      limit = d.dailyLimit; used = t?.calls ?? 0; left = limit - used; period = "day";
      leftLabel = `${fmt(left)} of ${fmt(limit)} ${d.unit} left today`;
    }
    const pct = limit ? Math.min(100, Math.max(0, (used / limit) * 100)) : 0;
    const metric = d.count ?? "results";
    const spark = week.map((day) => rs.find((r) => r.day === day)?.[metric] ?? 0).map(Number);
    // an AI call that failed gave no answer
    const got = Number(t?.[metric] ?? 0) - (d.gives === "answers" ? Number(t?.errors ?? 0) : 0);
    return { d, t, rs, pct, leftLabel, limit, spark, got, monthSpent: sum(monthRows, "amount") };
  }).filter((c) => c.rs.length > 0 || ["jsearch", "linkedin", "indeed", "naukri_free", "naukri", "adzuna", "gemini", "gmail_send", "scan_time", "database", "database_hours"].includes(c.d.key));

  const warn = cards.filter((c) => c.limit && c.pct >= 80);
  const order = ["gmail_send", "database_hours", "jsearch", "naukri", "adzuna", "hunter", "database"];
  const limited = cards.filter((c) => c.d.kind !== "free")
    .sort((a, b) => Number(b.pct >= 80) - Number(a.pct >= 80) || order.indexOf(a.d.key) - order.indexOf(b.d.key));
  const lists = [{ title: "Job sites", rows: cards.filter((c) => c.d.kind === "free" && !c.d.group) },
    { title: "AI, contacts and alerts", rows: cards.filter((c) => c.d.group === "work") }];

  return (
    <div className="space-y-6">
      <PageHeader icon={<Gauge size={22} />} title="Usage & limits"
        sub="What every source and API used today, what it gave back, and how much of each limit is left."
        aside={<Link href="/settings" className={cn(btn.base, btn.soft, "py-2 text-sm")}><Settings2 size={15} /> Search settings</Link>} />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="tile-violet" label="Postings read today · target 75,000" value={fmt(sum(todayRows.filter((r) => !NOT_JOBS.includes(r.source)), "results"))} />
        <Stat tone="tile-yellow" label="API calls today" value={fmt(sum(todayRows.filter((r) => !["scan_time", "database", "database_hours"].includes(r.source)), "calls"))} />
        <Stat tone="tile-dark" label="Errors today" value={fmt(sum(todayRows, "errors"))} />
        <Stat tone="tile-dark" label="Last updated" value={last ? timeAgo(last) : "–"} small />
      </section>

      {warn.length > 0 && (
        <p className="flex items-start gap-2 rounded-[22px] bg-[color-mix(in_srgb,var(--amber)_14%,transparent)] px-4 py-3 text-sm text-amber">
          <TriangleAlert size={17} className="mt-0.5 shrink-0" />
          Running low: {warn.map((c) => `${c.d.name} (${Math.round(c.pct)}% used)`).join(", ")}. {warn.some((c) => c.d.kind !== "store") ? " Lower its daily searches in Settings → Advanced." : ""}
        </p>
      )}

      {!rows.length && (
        <Panel className="p-6 text-sm text-muted">Usage appears here after the next scan (they run every hour).</Panel>
      )}

      <section>
        <h2 className="mb-3 font-display text-[20px]">What can run out</h2>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {limited.map(({ d, t, pct, leftLabel, limit, spark, got, monthSpent }) => {
            const planned = d.planKey && cov ? cov[d.planKey] : null;
            const low = limit > 0 && pct >= 80;
            return (
              <article key={d.key} className="glass flex flex-col rounded-[22px] p-5">
                <div className="flex items-start gap-3">
                  <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--c-ink)]", low ? "bg-[var(--amber)]" : "bg-[var(--c-yellow)]")}>{d.icon}</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-display text-[18px] leading-tight">{d.name}</p>
                    <p className="truncate text-xs text-muted">{d.via}</p>
                  </div>
                  {d.kind !== "store" && <State t={t} />}
                </div>

                {limit > 0 ? (
                  <div className="mt-4">
                    <div className="h-2.5 overflow-hidden rounded-full bg-[var(--track)]">
                      <div className={cn("h-full rounded-full", low ? "bg-[var(--amber)]" : "bg-[var(--c-yellow)]")} style={{ width: `${Math.max(pct, pct > 0 ? 2 : 0)}%` }} />
                    </div>
                    <p className="mt-1.5 text-sm text-muted">{leftLabel}</p>
                  </div>
                ) : (
                  <p className="mt-4 text-sm text-muted">
                    {d.kind === "money" || d.key === "jsearch" ? "What is left shows after the next search." : "What is left shows after the next scan."}
                    {d.key === "naukri" && monthSpent > 0 ? ` ~$${fmt(monthSpent, 2)} spent this month.` : ""}
                  </p>
                )}

                {d.kind !== "store" && (
                  <div className="mt-4 flex items-end justify-between gap-4">
                    <p className="text-sm text-muted">
                      <span className="block font-display text-[24px] leading-tight text-ink tabular">{fmt(got)}</span>
                      {d.gives ?? "jobs"} today{d.count === "calls" ? "" : ` from ${fmt(t?.calls ?? 0)} ${d.unit}`}
                    </p>
                    <Spark values={spark} label={d.gives ?? "jobs"} />
                  </div>
                )}

                {(planned || d.note) && (
                  <p className="mt-4 border-t border-[var(--stroke)] pt-3 text-xs text-muted">
                    {planned && planned.searches > 0 && <>Plan: {planned.perDay >= 2 * planned.searches ? `${fmt(planned.perDay)} a day, each of your ${fmt(planned.searches)} searches about ${Math.round(planned.perDay / planned.searches)} times`
                      : `${fmt(Math.min(planned.perDay, planned.searches))} of ${fmt(planned.searches)} searches a day${planned.days > 1 ? `, all covered every ${planned.days} days` : ""}`}. </>}
                    {d.note}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <section className="grid items-start gap-4 lg:grid-cols-2">
        {lists.map(({ title, rows: list }) => (
          <Panel key={title} className="p-5 md:p-6">
            <PanelTitle>{title}</PanelTitle>
            <ul className="divide-y divide-[var(--stroke)]">
              {list.map(({ d, t, got, spark }) => (
                <li key={d.key} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0" title={d.note}>
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--glass)] text-muted">{d.icon}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium leading-tight">{d.name}</p>
                    <p className={cn("truncate text-xs", t?.errors ? "text-rose" : "text-muted")}>
                      {t ? `${fmt(t.calls)} ${d.unit}${t.errors ? `, ${fmt(t.errors)} failed` : ""}` : "Idle today"}
                    </p>
                  </div>
                  <Spark values={spark} label={d.gives ?? "jobs"} small />
                  <p className="w-16 shrink-0 text-right font-display text-[18px] leading-tight tabular">{fmt(got)}
                    <span className="block font-sans text-[11px] font-normal text-faint">{d.gives ?? "jobs"}</span></p>
                </li>
              ))}
            </ul>
            {title === "Job sites" && cov && <p className="mt-4 border-t border-[var(--stroke)] pt-3 text-xs text-muted">
              Every one of your {fmt(cov.jobspy.searches)} searches gets its turn on LinkedIn, Indeed and Naukri, {fmt(cov.jobspy.perDay)} a day. The bars show the last seven days.</p>}
          </Panel>
        ))}
      </section>

      <Panel className="p-5 md:p-6">
        <PanelTitle>Free limits at a glance</PanelTitle>
        <ul className="grid gap-2 text-sm text-muted sm:grid-cols-2">
          <li>Google Jobs (RapidAPI JSearch): depends on your plan, read live from RapidAPI.</li>
          <li>Naukri (Apify): $5 of free credit a month, about 6,000 jobs.</li>
          <li>Adzuna: 250 calls a day.</li>
          <li>Hunter.io: 25 searches a month on the free plan.</li>
          <li>Gmail: about 500 emails a day. The app stops at 400.</li>
          <li>LinkedIn, Indeed, Foundit, Shine and the other job sites: free, read gently with pauses. A site that says no is left alone.</li>
          <li>Gemini, Gemma and Groq: a fixed number of free AI answers a day per model.</li>
          <li>Database on AWS Amplify&apos;s free plan: 100 hours of work a month and 1 GB.</li>
        </ul>
      </Panel>
    </div>
  );
}

function Stat({ label, value, tone, small }: { label: string; value: string; tone: string; small?: boolean }) {
  return (
    <div className={cn("tile reveal rounded-[18px] p-4 md:p-5", tone)}>
      <p className="muted-ink text-sm font-medium">{label}</p>
      <p className={cn("mt-2 font-display leading-none tabular", small ? "text-[22px]" : "text-[34px]")} suppressHydrationWarning>{value}</p>
    </div>
  );
}

function State({ t }: { t?: Row }) {
  return t?.errors ? <span className="rounded-full bg-[color-mix(in_srgb,var(--rose)_16%,transparent)] px-2 py-0.5 text-xs font-semibold text-rose">{t.errors} failed</span>
    : <span className="rounded-full bg-[var(--glass)] px-2 py-0.5 text-xs font-medium text-muted">{t ? "OK" : "Idle today"}</span>;
}

/** The last seven days, today last. */
function Spark({ values, label, small }: { values: number[]; label: string; small?: boolean }) {
  const max = Math.max(1, ...values);
  return (
    <div className={cn("flex shrink-0 items-end", small ? "h-7 gap-1" : "h-12 gap-2")} role="img" aria-label={`Last 7 days, ${label}: ${values.map((v) => fmt(v)).join(", ")}`}>
      {values.map((v, i) => (
        <span key={i} className={cn("rounded-full", small ? "w-1" : "w-2", i === values.length - 1 ? "bg-[#22d3ee]" : "bg-[rgba(167,139,250,0.6)]")}
          style={{ height: `${Math.max(12, (v / max) * 100)}%` }} title={fmt(v)} />
      ))}
    </div>
  );
}
