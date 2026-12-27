import Link from "next/link";
import { Gauge, Globe, Network, Search, Database, BriefcaseBusiness, Coins, Mail, Building2, Sparkles, AtSign, Send, Timer, TriangleAlert, Settings2 } from "lucide-react";
import { createClient } from "@/lib/db/server";
import type { SearchConfig } from "@/lib/types";
import { PageHeader, Panel, PanelTitle, btn } from "@/components/ui";
import { cn, timeAgo } from "@/lib/format";
import { coverage, type UniversalSearch } from "@/lib/search";

export const metadata = { title: "Usage & limits" };

type Row = { day: string; source: string; calls: number; results: number; errors: number; amount: number;
  quota_remaining: number | null; quota_limit: number | null; quota_unit: string | null; updated_at: string };

type Def = { key: string; name: string; via: string; icon: React.ReactNode; kind: "quota" | "daily" | "free" | "money";
  dailyLimit?: number; note?: string; planKey?: "jsearch" | "jobspy" | "naukri" | "adzuna"; unit?: string };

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
  { key: "database_hours", name: "Database time", via: "Your AWS Amplify plan", icon: <Timer size={18} />, kind: "quota", unit: "hours",
    note: "Counted from the length of the scans, so it is approximate. AWS pauses the free database, and the app with it, when a month's 100 hours are used. Scans thin out by themselves before that." },
  { key: "database", name: "Database storage", via: "PostgreSQL on your AWS", icon: <Database size={18} />, kind: "quota", unit: "MB",
    note: "Postings nobody acted on leave the list after three weeks and go after five. What you saved or applied to stays." },
  { key: "adzuna", name: "Adzuna", via: "Adzuna API · India", icon: <Coins size={18} />, kind: "daily", dailyLimit: 250, planKey: "adzuna", unit: "calls" },
  { key: "gmail_alerts", name: "Job-alert emails", via: "Your Gmail · free", icon: <Mail size={18} />, kind: "free", unit: "scans" },
  { key: "watchlist", name: "Company watchlist", via: "Career pages · free", icon: <Building2 size={18} />, kind: "free", unit: "checks" },
  { key: "bedrock", name: "AI on your AWS", via: "gpt-oss-120b · Amazon Bedrock", icon: <Sparkles size={18} />, kind: "free", unit: "calls",
    note: "First choice for scoring and writing, paid from your AWS credit. Starts by itself once AWS opens Bedrock for the account." },
  { key: "gemini", name: "AI scoring", via: "Google Gemini · free tier", icon: <Sparkles size={18} />, kind: "free", unit: "calls",
    note: "Scores jobs, and backs up Groq. Google doesn't report the free quota left; if it runs out, errors show here." },
  { key: "groq", name: "AI writing", via: "gpt-oss-120b · Groq free tier", icon: <Sparkles size={18} />, kind: "free", unit: "calls",
    note: "Writes CVs, emails and replies, and backs up Gemini. About 100 answers a day for each model." },
  { key: "company_site", name: "Recruiter emails", via: "Company websites · free", icon: <AtSign size={18} />, kind: "free", unit: "searches",
    note: "Reads companies' own contact and careers pages for a hiring address." },
  { key: "hunter", name: "Email finder", via: "Hunter.io", icon: <AtSign size={18} />, kind: "quota", unit: "searches" },
  { key: "serper", name: "LinkedIn HR posts & programmes", via: "Serper (Google search)", icon: <Search size={18} />, kind: "free", unit: "searches",
    note: "About 130 searches a day, also for company websites: 2,500 free, then about $1 per 1,000. Add SERPER_API_KEY in GitHub secrets to turn it on." },
  { key: "gmail_send", name: "Emails sent", via: "Your Gmail", icon: <Send size={18} />, kind: "quota", unit: "emails",
    note: "Applications, follow-ups and answers together, 400 in 24 hours. Gmail blocks a free mailbox for a day at 500." },
  { key: "whatsapp", name: "WhatsApp alerts", via: "Your spare-phone bot · free", icon: <Mail size={18} />, kind: "free", unit: "messages",
    note: "Sent from your spare phone (Settings → WhatsApp phone bot). Free and unlimited." },
  { key: "scan_time", name: "Scan time", via: "Your AWS · ECS Fargate", icon: <Timer size={18} />, kind: "free", unit: "minutes",
    note: "One scan starts at :05 past every hour. Paid from your AWS credit, by the minute." },
];

const omanDay = (offset = 0) => new Date(Date.now() + 4 * 3600e3 - offset * 86400e3).toISOString().slice(0, 10);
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
    if (d.kind === "quota" && q) {
      limit = Number(q.quota_limit); left = Number(q.quota_remaining); used = limit - left; period = (q.quota_unit ?? "").split("/")[1] ?? "month";
      leftLabel = d.unit === "MB" ? `${fmt(used)} MB used of ${fmt(limit)} MB`
        : period === "24 h" ? `${fmt(left)} of ${fmt(limit)} ${d.unit} left for the next hours` : `${fmt(left)} ${d.unit} left this ${period}`;
    } else if (d.kind === "money" && q) {
      limit = Number(q.quota_limit); left = Number(q.quota_remaining); used = limit - left; period = "month";
      leftLabel = `$${fmt(left, 2)} of $${fmt(limit, 2)} credit left`;
    } else if (d.kind === "daily" && d.dailyLimit) {
      limit = d.dailyLimit; used = t?.calls ?? 0; left = limit - used; period = "day";
      leftLabel = `${fmt(left)} of ${fmt(limit)} ${d.unit} left today`;
    }
    const pct = limit ? Math.min(100, Math.max(0, (used / limit) * 100)) : 0;
    const metric = d.key === "scan_time" ? "amount" : ["bedrock", "gemini", "groq", "gmail_send", "hunter", "whatsapp"].includes(d.key) ? "calls" : "results";
    const spark = week.map((day) => rs.find((r) => r.day === day)?.[metric] ?? 0).map(Number);
    return { d, t, rs, pct, leftLabel, limit, spark, monthSpent: sum(monthRows, "amount") };
  }).filter((c) => c.rs.length > 0 || ["jsearch", "linkedin", "indeed", "naukri_free", "naukri", "adzuna", "gemini", "gmail_send", "scan_time", "database", "database_hours"].includes(c.d.key));

  const warn = cards.filter((c) => c.limit && c.pct >= 80);

  return (
    <div className="space-y-6">
      <PageHeader icon={<Gauge size={22} />} title="Usage & limits"
        sub="What every source and API used today, what it gave back, and how much of each limit is left."
        aside={<Link href="/settings" className={cn(btn.base, btn.soft, "py-2 text-sm")}><Settings2 size={15} /> Search settings</Link>} />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="tile-violet" label="Postings read today · target 75,000" value={fmt(sum(todayRows.filter((r) => !["bedrock", "gemini", "groq", "company_site", "serper", "hunter", "gmail_send", "github_actions", "scan_time", "database", "database_hours", "gmail_alerts", "whatsapp"].includes(r.source)), "results"))} />
        <Stat tone="tile-yellow" label="API calls today" value={fmt(sum(todayRows.filter((r) => !["scan_time", "database", "database_hours"].includes(r.source)), "calls"))} />
        <Stat tone="tile-dark" label="Errors today" value={fmt(sum(todayRows, "errors"))} />
        <Stat tone="tile-dark" label="Last updated" value={last ? timeAgo(last) : "–"} small />
      </section>

      {warn.length > 0 && (
        <p className="flex items-start gap-2 rounded-[22px] bg-[color-mix(in_srgb,var(--amber)_14%,transparent)] px-4 py-3 text-sm text-amber">
          <TriangleAlert size={17} className="mt-0.5 shrink-0" />
          Running low: {warn.map((c) => `${c.d.name} (${Math.round(c.pct)}% used)`).join(", ")}. Lower its daily searches in Settings → Advanced.
        </p>
      )}

      {!rows.length && (
        <Panel className="p-6 text-sm text-muted">Usage appears here after the next scan (they run every hour).</Panel>
      )}

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {cards.map(({ d, t, pct, leftLabel, limit, spark, monthSpent }) => {
          const planned = d.planKey && cov ? cov[d.planKey] : null;
          const low = limit > 0 && pct >= 80;
          return (
            <article key={d.key} className="glass flex flex-col rounded-[22px] p-5">
              <div className="flex items-start gap-3">
                <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-full", low ? "bg-[var(--amber)] text-[var(--c-ink)]" : "bg-[var(--c-yellow)] text-[var(--c-ink)]")}>{d.icon}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-display text-[18px] leading-tight">{d.name}</p>
                  <p className="truncate text-xs text-muted">{d.via}</p>
                </div>
                {t?.errors ? <span className="rounded-full bg-[color-mix(in_srgb,var(--rose)_16%,transparent)] px-2 py-0.5 text-xs font-semibold text-rose">{t.errors} failed</span>
                  : <span className="rounded-full bg-[var(--glass)] px-2 py-0.5 text-xs font-medium text-muted">{t ? "OK" : "Idle today"}</span>}
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2">
                <div className="rounded-2xl bg-[var(--glass)] px-3 py-2.5">
                  <p className="text-xs text-muted">{d.key === "scan_time" ? "Minutes today" : `${(d.unit ?? "calls").replace(/^./, (c) => c.toUpperCase())} today`}</p>
                  <p className="font-display text-[24px] leading-tight tabular">{fmt(d.key === "scan_time" ? Number(t?.amount ?? 0) : (t?.calls ?? 0))}</p>
                </div>
                <div className="rounded-2xl bg-[var(--glass)] px-3 py-2.5">
                  <p className="text-xs text-muted">{["bedrock", "gemini", "groq"].includes(d.key) ? "Answers" : d.key === "hunter" || d.key === "company_site" ? "Emails found" : d.key === "gmail_send" || d.key === "whatsapp" ? "Sent" : d.key === "github_actions" ? "Scans" : "Jobs today"}</p>
                  <p className="font-display text-[24px] leading-tight tabular">{fmt(d.key === "github_actions" ? (t?.calls ?? 0) : ["bedrock", "gemini", "groq"].includes(d.key) ? (t ? t.calls - t.errors : 0) : (t?.results ?? 0))}</p>
                </div>
              </div>

              {limit > 0 ? (
                <div className="mt-4">
                  <div className="h-2.5 overflow-hidden rounded-full bg-[var(--track)]">
                    <div className={cn("h-full rounded-full", low ? "bg-[var(--amber)]" : "bg-[var(--c-yellow)]")} style={{ width: `${Math.max(pct, pct > 0 ? 2 : 0)}%` }} />
                  </div>
                  <p className="mt-1.5 text-xs text-muted">{leftLabel}</p>
                </div>
              ) : (
                <p className="mt-4 text-xs text-muted">
                  {d.kind === "quota" ? "Limit shows after the first search reports it." : d.kind === "money" ? "Credit shows after the next Naukri search." : "No usage limit."}
                  {d.key === "naukri" && monthSpent > 0 ? ` ~$${fmt(monthSpent, 2)} spent this month.` : ""}
                </p>
              )}

              <Spark values={spark} />
              <p className="mt-1 flex justify-between text-[10px] text-faint"><span>7 days ago</span>
                <span>{d.key === "github_actions" ? "minutes" : ["bedrock", "gemini", "groq", "gmail_send", "hunter", "whatsapp"].includes(d.key) ? d.unit : "jobs"} per day</span><span>today</span></p>

              {(planned || d.note) && (
                <p className="mt-3 border-t border-[var(--stroke)] pt-3 text-xs text-muted">
                  {planned && planned.searches > 0 && <>Plan: {planned.perDay >= 2 * planned.searches ? `${fmt(planned.perDay)} a day, each of your ${fmt(planned.searches)} searches about ${Math.round(planned.perDay / planned.searches)} times`
                    : `${fmt(Math.min(planned.perDay, planned.searches))} of ${fmt(planned.searches)} searches a day${planned.days > 1 ? `, all covered every ${planned.days} days` : ""}`}. </>}
                  {d.note}
                </p>
              )}
            </article>
          );
        })}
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
          <li>Gemini and Groq: a fixed number of free AI answers a day per model.</li>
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

function Spark({ values }: { values: number[] }) {
  const max = Math.max(1, ...values);
  return (
    <div className="mt-4 flex h-14 items-end justify-between px-1" role="img" aria-label="Last 7 days">
      {values.map((v, i) => (
        <div key={i} className={cn("w-2.5 rounded-full", i === values.length - 1 ? "bg-[#22d3ee] shadow-[0_0_10px_rgba(34,211,238,0.7)]" : "bg-[rgba(167,139,250,0.6)]")}
          style={{ height: `${Math.max(10, (v / max) * 100)}%` }} title={String(v)} />
      ))}
    </div>
  );
}
