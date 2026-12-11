import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Same rules as radar/mailer.py: strong match, recruiter email, not nationals-only, recent, nothing in the outbox,
 *  one company per 30 days. */
export type ApplyCfg = { min_score?: number; daily_cap?: number; max_age_days?: number; lookups_per_day?: number };
export type Eligible = { id: string; title: string; company: string; location: string; description: string; ai_score: number;
  ai_reason: string | null; matched_skills: string[]; emails: string[] };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// Not application inboxes: no-reply, disability-accommodation, legal, sales/support mailboxes...
const NO_REPLY = /no-?reply|do-?not-?reply|mailer-daemon|notifications?@|alerts?@|noreply|bounce|example\.|accommodat|accessib|privacy|legal|compliance|ethics|security|abuse|unsubscribe|^(?:sales|marketing|support|helpdesk|billing|press|media|investors?|ir|webmaster|postmaster)@/i;
const DAY = 86400e3;

export const companyKey = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");

export function recruiterEmail(emails: string[] | null | undefined): string | null {
  for (const raw of emails ?? []) {
    const e = String(raw).trim().replace(/^[.,;:<>()]+|[.,;:<>()]+$/g, "").toLowerCase();
    if (EMAIL_RE.test(e) && !NO_REPLY.test(e)) return e;
  }
  return null;
}

/** Start of today in Oman time, as an ISO string. */
export function omanDayStart(now = Date.now()) {
  const d = new Date(now + 4 * 3600e3);
  d.setUTCHours(0, 0, 0, 0);
  return new Date(d.getTime() - 4 * 3600e3).toISOString();
}

export async function eligibleJobs(supabase: SupabaseClient, cfg: ApplyCfg): Promise<Eligible[]> {
  const minScore = cfg.min_score ?? 80;
  const maxAge = cfg.max_age_days ?? 21;
  const now = Date.now();
  const { data: rows } = await supabase.from("jobs")
    .select("id,title,company,location,description,ai_score,ai_reason,matched_skills,emails")
    .in("status", ["new", "saved"]).gte("ai_score", minScore).eq("nationality_restricted", false)
    .not("emails", "eq", "{}").gte("found_at", new Date(now - maxAge * DAY).toISOString())
    .order("ai_score", { ascending: false }).limit(80);
  const jobs = ((rows ?? []) as Eligible[]).filter((j) => recruiterEmail(j.emails));
  if (!jobs.length) return [];

  const [{ data: queued }, { data: recent }] = await Promise.all([
    supabase.from("outbox").select("job_id").in("job_id", jobs.map((j) => j.id)),
    supabase.from("outbox").select("jobs(company)").neq("state", "skipped").gte("created_at", new Date(now - 30 * DAY).toISOString()),
  ]);
  const done = new Set((queued ?? []).map((r) => r.job_id as string));
  const seen = new Set(((recent ?? []) as { jobs: { company: string } | { company: string }[] | null }[])
    .flatMap((r) => (Array.isArray(r.jobs) ? r.jobs : r.jobs ? [r.jobs] : []).map((j) => companyKey(j.company))).filter(Boolean));
  const out: Eligible[] = [];
  for (const j of jobs) {
    if (done.has(j.id)) continue;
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
