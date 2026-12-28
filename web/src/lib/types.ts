export type JobStatus = "new" | "saved" | "applied" | "interview" | "offer" | "rejected" | "hidden";

export type Job = {
  id: string;
  title: string;
  company: string;
  location: string;
  country: string;
  url: string;
  source: string;
  origin: string;
  description: string;
  posted: string | null;
  salary: string;
  emails: string[];
  phones: string[];
  flags: string[];
  keyword_score: number;
  ai_score: number | null;
  ai_reason: string | null;
  ai_summary: string | null;
  matched_skills: string[];
  missing_skills: string[];
  nationality_restricted: boolean;
  min_experience: number | null;
  status: JobStatus;
  notes: string;
  applied_at: string | null;
  status_updated_at: string | null;
  found_at: string;
  ai_salary: string | null;
  interview_at: string | null;
  interview_note: string;
  reminded_at: string | null;
};

export type JobListItem = Pick<
  Job,
  | "id" | "title" | "company" | "location" | "country" | "source" | "url" | "posted" | "salary"
  | "ai_score" | "ai_summary" | "status" | "found_at" | "nationality_restricted" | "emails" | "flags" | "ai_salary"
>;

export const LIST_COLUMNS =
  "id,title,company,location,country,source,url,posted,salary,ai_score,ai_summary,status,found_at,nationality_restricted,emails,flags,ai_salary";

export type ApplyKit = {
  job_id: string;
  cover_letter: string | null;
  email_subject: string | null;
  email_body: string | null;
  cv_bullets: string[];
  interview_questions: { q: string; tip: string }[];
  company_brief: string | null;
  created_at: string;
  tailored_cv: TailoredCv | null;
  outreach: { connection_note: string; recruiter_message: string; referral_request: string } | null;
  form_answers: { question: string; answer: string }[] | null;
  followup: { subject: string; body: string } | null;
};

export type TailoredCv = {
  name: string; headline: string;
  contact: { email?: string; phone?: string; location?: string; linkedin?: string };
  summary: string; skills: string[];
  experience: { role: string; company: string; period: string; bullets: string[] }[];
  projects?: { name: string; bullets: string[] }[];
  education: { degree: string; school: string; year: string }[];
  certifications: string[];
  ats?: { score: number; have: string[]; missing: string[] };
};

/** Your CV for one kind of role (radar/cv_versions.py). */
export type CvVersion = { role: string; name: string; cv: TailoredCv; asked: { term: string; percent: number | null }[]; made_by: string; updated_at: string };

/** A recruiter's answer to an application, and what went back (radar/replies.py). */
export type Reply = {
  id: string; job_id: string; from_email: string; subject: string; body: string; received_at: string; kind: string; summary: string | null;
  open_questions: string[]; state: "noted" | "needs_you" | "answering" | "answered" | "done"; answer: string | null; answered_at: string | null;
};

export type Watch = {
  id: string; company: string; ats: "greenhouse" | "lever" | "ashby" | "workable" | "smartrecruiters"; slug: string;
  last_checked: string | null; last_count: number | null; last_error: string | null;
};

export type Profile = {
  full_name: string | null;
  headline: string | null;
  email: string | null;
  phone: string | null;
  location: string | null;
  linkedin: string | null;
  summary: string | null;
  skills: string[];
  experience_years: number | null;
  cv_text: string | null;
  cv_path: string | null;
  cv_file_name: string | null;
  autofill?: Record<string, unknown>;
  updated_at: string;
};

export type SearchConfig = {
  search?: { roles: string[]; skills: string[]; companies: string[]; locations: { country: string; city: string; weight?: number }[];
    posted_days?: number; max_experience?: number | null; any_fresher?: boolean };
  scale?: { enabled?: boolean; github_ok?: boolean; aws_plan?: "free" | "pro" };
  jsearch?: { enabled?: boolean; daily?: number; date_posted?: string; queries?: { q: string; country: string }[] };
  adzuna?: { enabled?: boolean; daily?: number; max_days_old?: number; queries?: { what: string; where?: string; country: string }[] };
  gmail?: { enabled?: boolean; label?: string };
  boards?: { enabled?: boolean; off?: string[] };
  careers?: { enabled?: boolean };
  whatsapp?: { when?: "morning" | "every_scan" | "off" };
  naukri?: { enabled?: boolean; daily?: number; freshness?: number; max_jobs?: number; experience?: number | null; stop_at?: number;
    queries?: { keywords: string; location?: string }[] };
  filters?: {
    max_experience_years?: number;
    title_include?: string[];
    title_exclude?: string[];
    priority_keywords?: Record<string, number>;
  };
  digest?: { max_jobs?: number; notify_when_empty?: boolean };
  apply?: { min_score?: number; daily_cap?: number; max_age_days?: number; lookups_per_day?: number; cv_mode?: "uploaded" | "tailored";
    rule?: "score" | "my_fields" | "fresher_pay"; min_monthly_inr?: number; include_unlisted_salary?: boolean; max_experience_years?: number };
  replies?: { auto?: boolean; based_in?: string; utc_offset?: number; from?: string; to?: string };
  jobspy?: { enabled?: boolean; daily?: number; workers?: number; sites?: string[]; hours_old?: number; results_per_search?: number; keywords?: string[];
    locations?: { name: string; country: string; label: string }[] };
  [k: string]: unknown;
};

export type Settings = {
  config: SearchConfig;
  apply_mode: "approve" | "auto_score" | "full_auto";
  min_alert_score: number;
  mail_ok: boolean | null;
  mail_checked_at: string | null;
  mail_error: string | null;
  mail_paused_until?: string | null;
};

/** A recruiter or hiring desk, written down by radar/hr_book.py with the texts to send. */
export type HrContact = {
  contact_key: string; name: string | null; company: string; role: string | null; city: string | null; country: string | null;
  phone: string | null; on_whatsapp: boolean | null; email: string | null; job_id: string | null; score: number | null; source: string | null;
  whatsapp_text: string | null; followup_text: string | null; email_subject: string | null; email_text: string | null;
  state: "new" | "messaged" | "answered" | "done"; messaged_at: string | null; first_seen: string; last_seen: string;
};

export type Outbox = {
  job_id: string; to_email: string; subject: string; body: string;
  state: "draft" | "approved" | "sent" | "failed" | "skipped"; mode: "review" | "auto" | "manual";
  error: string | null; created_at: string; approved_at: string | null; sent_at: string | null;
};

export type Stats = {
  total: number;
  new_today: number;
  strong: number;
  avg_score: number | null;
  status: Partial<Record<JobStatus, number>>;
  by_day: { day: string; n: number }[];
  by_source: { name: string; n: number }[];
  by_country: { name: string; n: number }[];
  score_bands: { high: number; mid: number; low: number; unscored: number };
  last_run: { started_at: string; fetched: number; matched: number; new_jobs: number; scored: number; errors: string[] } | null;
};

export const PIPELINE: { status: JobStatus; label: string }[] = [
  { status: "saved", label: "Saved" },
  { status: "applied", label: "Applied" },
  { status: "interview", label: "Interview" },
  { status: "offer", label: "Offer" },
  { status: "rejected", label: "Closed" },
];

export const STATUS_LABEL: Record<JobStatus, string> = {
  new: "New", saved: "Saved", applied: "Applied", interview: "Interview",
  offer: "Offer", rejected: "Closed", hidden: "Hidden",
};
