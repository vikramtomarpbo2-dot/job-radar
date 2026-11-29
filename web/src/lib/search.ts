import type { SearchConfig } from "./types";

/** Universal search (mirrors radar/plan.py): roles, skills and companies x locations drive every source. */
export type Loc = { country: string; city: string };
export type UniversalSearch = { roles: string[]; skills: string[]; companies: string[]; locations: Loc[]; posted_days?: number };

export const LOCATION_GROUPS: { country: string; cities: string[] }[] = [
  { country: "Oman", cities: ["Muscat", "Sohar", "Salalah", "Duqm", "Nizwa", "Sur"] },
  { country: "UAE", cities: ["Dubai", "Abu Dhabi", "Sharjah", "Ajman", "Ras Al Khaimah"] },
  { country: "Saudi Arabia", cities: ["Riyadh", "Jeddah", "Dammam", "Al Khobar", "Jubail"] },
  { country: "Qatar", cities: ["Doha"] },
  { country: "Kuwait", cities: ["Kuwait City"] },
  { country: "Bahrain", cities: ["Manama"] },
  { country: "India", cities: ["Delhi NCR", "Gurugram", "Noida", "Mumbai", "Pune", "Bengaluru", "Hyderabad", "Chennai",
    "Ahmedabad", "Kolkata", "Jaipur", "Indore", "Vadodara", "Chandigarh", "Coimbatore"] },
];

export const ROLE_SUGGESTIONS = ["Operational Excellence Specialist", "Continuous Improvement Engineer", "Lean Six Sigma Engineer",
  "Process Excellence Manager", "Business Excellence Analyst", "Industrial Engineer", "Production Engineer", "Process Engineer",
  "Quality Engineer", "Manufacturing Engineer", "Business Analyst", "Operations Analyst", "Supply Chain Analyst", "Project Engineer",
  "Management Trainee", "Graduate Engineer Trainee"];
export const SKILL_SUGGESTIONS = ["Lean Six Sigma", "Six Sigma Green Belt", "Continuous Improvement", "Process Improvement", "Kaizen",
  "5S", "TPM", "Value Stream Mapping", "Root Cause Analysis", "Minitab", "Power BI", "SAP", "Data Analysis", "Project Management"];

export const DEFAULT_BUDGET = { jsearch: 6, naukri: 6, jobspy: 48, adzuna: 6 } as const;
export const SOURCES = [
  { k: "jsearch", l: "Google Jobs", d: "LinkedIn, Indeed, Bayt and company sites via Google" },
  { k: "linkedin", l: "LinkedIn", d: "Public job search" },
  { k: "indeed", l: "Indeed", d: "Public job search" },
  { k: "glassdoor", l: "Glassdoor", d: "Often blocks automated searches" },
  { k: "bayt", l: "Bayt", d: "Gulf jobs, often empty from GitHub servers" },
  { k: "naukri", l: "Naukri", d: "India only, via Apify" },
  { k: "adzuna", l: "Adzuna", d: "India only" },
  { k: "gmail", l: "Job-alert emails", d: "Your Gmail JobAlerts label" },
] as const;

const ROLE_WORD = /\b(engineer|analyst|manager|lead|specialist|executive|officer|consultant|coordinator|supervisor|trainee|associate|head|excellence)\b/i;
const titleCase = (s: string) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** First-time setup: builds the universal search from the old per-source settings. */
export function seedFromLegacy(cfg: SearchConfig): UniversalSearch {
  const words = new Map<string, string>();
  for (const k of [...(cfg.jobspy?.keywords ?? []), ...(cfg.naukri?.queries ?? []).map((q) => q.keywords), ...(cfg.adzuna?.queries ?? []).map((q) => q.what)]) {
    const t = String(k ?? "").trim();
    if (t && !words.has(t.toLowerCase())) words.set(t.toLowerCase(), titleCase(t));
  }
  const all = [...words.values()];
  const locations: Loc[] = [];
  const add = (l: Loc) => { if (!locations.some((x) => x.country === l.country && x.city === l.city)) locations.push(l); };
  for (const l of cfg.jobspy?.locations ?? []) {
    const g = LOCATION_GROUPS.find((x) => x.country === l.label || x.country.toLowerCase() === l.country);
    if (g) add({ country: g.country, city: "" });
  }
  const indiaCities = [...(cfg.naukri?.queries ?? []).map((q) => q.location), ...(cfg.adzuna?.queries ?? []).map((q) => q.where)];
  if (indiaCities.some((c) => /delhi/i.test(c ?? ""))) add({ country: "India", city: "Delhi NCR" });
  return { roles: all.filter((t) => ROLE_WORD.test(t)), skills: all.filter((t) => !ROLE_WORD.test(t)), companies: [], locations, posted_days: 1 };
}

export function terms(s: UniversalSearch) {
  const seen = new Set<string>();
  return [...s.roles, ...s.skills, ...s.companies].map((t) => t.trim()).filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
}

/** Searches per source and how many run a day (same numbers as plan.coverage in the scanner). */
export function coverage(s: UniversalSearch, cfg: SearchConfig) {
  const n = terms(s).length;
  const all = n * s.locations.length;
  const india = n * s.locations.filter((l) => l.country === "India").length;
  const b = (k: keyof typeof DEFAULT_BUDGET) => Number((cfg[k] as { daily?: number } | undefined)?.daily ?? DEFAULT_BUDGET[k]);
  const row = (searches: number, perDay: number) => ({ searches, perDay: Math.min(searches, perDay), days: searches ? Math.ceil(searches / Math.max(1, Math.min(searches, perDay))) : 0 });
  return {
    jsearch: row(all, b("jsearch")),
    jobspy: row(all, b("jobspy")),
    naukri: row(india, b("naukri")),
    adzuna: { searches: india, perDay: Math.min(india, b("adzuna") * 8), days: india ? Math.ceil(india / (b("adzuna") * 8)) : 0 },
  };
}
