import "server-only";
import type { DbClient as SupabaseClient } from "@/lib/db/server";
import { chunks } from "@/lib/db/chunks";
import { priority, verdict, worthApplying } from "@/lib/fields";

/** Same rules as radar/mailer.py: who to write to (fits), recruiter email, not nationals-only, recent, nothing in the
 *  outbox, one company per 30 days. */
export type ApplyCfg = { min_score?: number; daily_cap?: number; max_age_days?: number; lookups_per_day?: number;
  rule?: "score" | "my_fields" | "fresher_pay"; min_monthly_inr?: number; include_unlisted_salary?: boolean; max_experience_years?: number };
export type Eligible = { id: string; title: string; company: string; location: string; description: string; ai_score: number | null;
  ai_reason: string | null; matched_skills: string[]; emails: string[]; salary?: string | null; min_experience?: number | null;
  flags?: string[] | null; nationality_restricted?: boolean | null };

/** "my_fields" in Settings ("fresher_pay" is its old name): your fields first, then entry-level jobs open to any graduate. */
export const byFields = (cfg: ApplyCfg) => cfg.rule === "my_fields" || cfg.rule === "fresher_pay";
const OPEN_SHARE = 0.2; // at most this part of the daily cap goes to jobs outside your fields

const FX_INR: Record<string, number> = { INR: 1, AED: 22.7, OMR: 216, SAR: 22.2, QAR: 22.9, KWD: 270, BHD: 220, USD: 84, EUR: 90, GBP: 105 };

/** Top of the posted pay range per month in rupees; null when no pay is shown or it can't be read. */
export function monthlyInr(salary: string | null | undefined): number | null {
  const s = (salary ?? "").trim();
  if (!s) return null;
  const cur = s.match(/^([A-Z]{3})\b/)?.[1] ?? (/₹|\brs\.?|\binr\b|lpa|lakh|\blac\b/i.test(s) ? "INR" : "");
  const rate = FX_INR[cur];
  if (!rate) return null;
  const values = [...s.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(lakhs?|lacs?|lpa|l|k)?\b/gi)].map(([, n, u]) => {
    const v = parseFloat(n.replace(/,/g, ""));
    const unit = (u ?? "").toLowerCase();
    return v * (unit.startsWith("l") ? 100000 : unit === "k" ? 1000 : 1);
  });
  if (!values.length) return null;
  const top = Math.max(...values);
  const period = /\/\s*year|per annum|\bp\.?a\b|lpa|annual/i.test(s) ? "year" : /\/\s*month|per month|monthly|\bpm\b/i.test(s) ? "month"
    : /\/\s*week|per week/i.test(s) ? "week" : /\/\s*day|per day|daily/i.test(s) ? "day" : /\/\s*h(ou)?r|per hour|hourly/i.test(s) ? "hour"
    : top >= 200000 ? "year" : "month";
  const perMonth = { year: top / 12, month: top, week: (top * 52) / 12, day: top * 26, hour: top * 8 * 26 }[period];
  return perMonth * rate;
}

export function fits(j: Pick<Eligible, "title" | "description" | "flags" | "nationality_restricted" | "ai_score" | "salary" | "min_experience">, cfg: ApplyCfg) {
  if (!byFields(cfg)) return (j.ai_score ?? 0) >= (cfg.min_score ?? 80) && verdict(j) !== "never";
  if (!worthApplying(j)) return false;
  if (j.min_experience != null && j.min_experience > (cfg.max_experience_years ?? 3)) return false;
  const pay = monthlyInr(j.salary);
  return pay == null ? cfg.include_unlisted_salary ?? true : pay >= (cfg.min_monthly_inr ?? 35000);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Not application inboxes: no-reply, disability-accommodation, legal, sales/support mailboxes...
const NO_REPLY = /no-?reply|do-?not-?reply|mailer-daemon|notifications?@|alerts?@|noreply|bounce|example\.|accommodat|accessib|privacy|legal|compliance|ethics|security|abuse|unsubscribe|^(?:sales|marketing|support|helpdesk|billing|press|media|investors?|ir|webmaster|postmaster)@/i;
const DAY = 86400e3;

export const companyKey = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");

const GENERAL = /^(?:info|contact(?:us)?|office|admin|enquir(?:y|ies)|inquir(?:y|ies)|mail|hello|corporate)@/i;

/** Where to apply: a person or a hiring inbox if the posting names one, else info@ and the like. */
export function recruiterEmail(emails: string[] | null | undefined): string | null {
  const ok = (emails ?? []).map((raw) => String(raw).trim().replace(/^[.,;:<>()]+|[.,;:<>()]+$/g, "").toLowerCase())
    .filter((e) => EMAIL_RE.test(e) && !NO_REPLY.test(e));
  return ok.find((e) => !GENERAL.test(e)) ?? ok[0] ?? null;
}

/** Start of today in Oman time, as an ISO string. */
export function omanDayStart(now = Date.now()) {
  const d = new Date(now + 4 * 3600e3);
  d.setUTCHours(0, 0, 0, 0);
  return new Date(d.getTime() - 4 * 3600e3).toISOString();
}

export async function eligibleJobs(supabase: SupabaseClient, cfg: ApplyCfg): Promise<Eligible[]> {
  const maxAge = cfg.max_age_days ?? 21;
  const now = Date.now();
  const mine = byFields(cfg);
  let q = supabase.from("jobs")
    .select("id,title,company,location,country,description,ai_score,ai_reason,matched_skills,emails,salary,min_experience,flags")
    .in("status", ["new", "saved"]).eq("nationality_restricted", false)
    .not("emails", "eq", "{}").gte("found_at", new Date(now - maxAge * DAY).toISOString());
  q = mine ? q.gte("ai_score", 15).order("ai_score", { ascending: false }).limit(300)
    : q.gte("ai_score", cfg.min_score ?? 80).order("ai_score", { ascending: false }).limit(80);
  const { data: rows } = await q;
  const jobs = ((rows ?? []) as Eligible[])
    .filter((j) => recruiterEmail(j.emails) && fits(j, cfg) && !(j.flags ?? []).some((f) => f.includes("scam")))
    .map((j) => ({ j, own: verdict(j) === "own", rank: priority(j) }))
    .sort((a, b) => Number(b.own) - Number(a.own) || b.rank - a.rank).map((x) => x.j); // yours first, the best of them first
  if (!jobs.length) return [];

  const [queuedParts, { data: recent }] = await Promise.all([
    Promise.all(chunks(jobs.map((j) => j.id)).map((ids) => supabase.from("outbox").select("job_id").in("job_id", ids))),
    supabase.from("outbox").select("jobs(company)").neq("state", "skipped").gte("created_at", new Date(now - 30 * DAY).toISOString()),
  ]);
  const done = new Set(queuedParts.flatMap((r) => r.data ?? []).map((r) => r.job_id as string));
  const seen = new Set(((recent ?? []) as { jobs: { company: string } | { company: string }[] | null }[])
    .flatMap((r) => (Array.isArray(r.jobs) ? r.jobs : r.jobs ? [r.jobs] : []).map((j) => companyKey(j.company))).filter(Boolean));
  const out: Eligible[] = [];
  let open = mine ? Math.max(1, Math.round((cfg.daily_cap ?? 5) * OPEN_SHARE)) : Infinity;
  for (const j of jobs) {
    if (done.has(j.id) || (verdict(j) === "open" && open-- <= 0)) continue;
    const key = companyKey(j.company);
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(j);
  }
  return out;
}

/** Applications drafted or queued today by auto-apply (counts towards the daily cap). */
export async function usedToday(supabase: SupabaseClient) {
  const { count } = await supabase.from("outbox").select("job_id", { count: "exact", head: true })
    .neq("mode", "manual").gte("created_at", omanDayStart());
  return count ?? 0;
}
