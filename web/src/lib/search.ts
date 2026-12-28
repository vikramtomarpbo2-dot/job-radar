import type { SearchConfig } from "./types";

/** Universal search (mirrors radar/plan.py): roles, skills and companies x locations drive every source. */
export type Loc = { country: string; city: string; weight?: number };
export type UniversalSearch = { roles: string[]; skills: string[]; companies: string[]; locations: Loc[]; posted_days?: number;
  max_experience?: number | null; any_fresher?: boolean };
export const PRIORITIES = [{ w: 4, l: "Top" }, { w: 2, l: "High" }, { w: 1, l: "Normal" }, { w: 0.5, l: "Low" }];

export const LOCATION_GROUPS: { country: string; cities: string[] }[] = [
  { country: "India", cities: ["New Delhi", "Delhi NCR", "Gurugram", "Noida", "Greater Noida", "Faridabad", "Ghaziabad", "Mumbai",
    "Navi Mumbai", "Thane", "Pune", "Bengaluru", "Hyderabad", "Chennai", "Ahmedabad", "Kolkata", "Jaipur", "Indore", "Vadodara",
    "Chandigarh", "Coimbatore", "Lucknow", "Nagpur", "Aurangabad", "Nashik", "Surat", "Rajkot", "Bhopal", "Jamshedpur", "Raipur",
    "Bhubaneswar", "Visakhapatnam", "Bhiwadi", "Haridwar", "Rudrapur", "Ludhiana", "Kanpur", "Kochi", "Goa"] },
  { country: "Oman", cities: ["Muscat", "Sohar", "Salalah", "Duqm", "Nizwa", "Sur"] },
  { country: "UAE", cities: ["Dubai", "Abu Dhabi", "Sharjah", "Ajman", "Ras Al Khaimah"] },
  { country: "Saudi Arabia", cities: ["Riyadh", "Jeddah", "Dammam", "Al Khobar", "Jubail"] },
  { country: "Qatar", cities: ["Doha"] },
  { country: "Kuwait", cities: ["Kuwait City"] },
  { country: "Bahrain", cities: ["Manama"] },
];

export const ROLE_SUGGESTIONS = ["Business Analyst", "Business Consultant", "Business Operations Analyst", "Operations Consultant",
  "Process Improvement Analyst", "Management Analyst", "Project Coordinator", "Operations Manager", "Strategy and Operations", "MIS Executive",
  "Data Analyst", "Operations Analyst", "Continuous Improvement Engineer", "Business Excellence", "Management Trainee", "Production Engineer",
  "Quality Engineer", "Graduate Engineer Trainee"];
export const SKILL_SUGGESTIONS = ["Lean Six Sigma", "Six Sigma Green Belt", "Continuous Improvement", "Process Improvement", "Kaizen",
  "5S", "TPM", "Value Stream Mapping", "Root Cause Analysis", "Minitab", "Power BI", "SAP", "Data Analysis", "Project Management"];

export const DEFAULT_BUDGET = { jsearch: 6, naukri: 12, jobspy: 48, adzuna: 6 } as const;
export const SCALE_BUDGET = { jobspy: 1280, adzuna: 10 } as const; // besides one search a day across India for every term
const LINKEDIN = 640; // LinkedIn gets no share of the searches beyond this many (radar/plan.py)
/** Postings a search on each board brought on 28 December 2026, as deep as radar/boards.py reads now. */
const BOARD_YIELD: Record<string, number> = { shine: 290, apna: 240, foundit: 105, internshala: 38, iimjobs: 6, hirist: 5, himalayas: 3, amazon: 2 };
export const SOURCES = [
  { k: "jsearch", l: "Google Jobs", d: "LinkedIn, Indeed, Bayt and company sites via Google" },
  { k: "linkedin", l: "LinkedIn", d: "Public job search" },
  { k: "indeed", l: "Indeed", d: "Public job search" },
  { k: "glassdoor", l: "Glassdoor", d: "Often blocks automated searches" },
  { k: "bayt", l: "Bayt", d: "Gulf jobs, often empty" },
  { k: "naukri_free", l: "Naukri (free)", d: "India only, public search alongside LinkedIn and Indeed" },
  { k: "naukri", l: "Naukri (Apify)", d: "India only, paid from the $5 monthly Apify credit" },
  { k: "adzuna", l: "Adzuna", d: "India only" },
  { k: "foundit", l: "Foundit", d: "Formerly Monster India; some postings show the recruiter's number" },
  { k: "shine", l: "Shine", d: "India only" },
  { k: "apna", l: "Apna", d: "Entry-level jobs in Indian cities" },
  { k: "internshala", l: "Internshala", d: "Fresher jobs in India" },
  { k: "iimjobs", l: "iimjobs", d: "Consulting, operations and analyst jobs in India" },
  { k: "hirist", l: "hirist", d: "Technology and analyst jobs in India" },
  { k: "himalayas", l: "Himalayas", d: "Remote jobs open to India" },
  { k: "amazon", l: "Amazon", d: "Amazon's own openings in India" },
  { k: "careers", l: "Company career sites", d: "About 700 employers' own sites with openings in India, read once a day" },
  { k: "gmail", l: "Job-alert emails", d: "Your Gmail JobAlerts label" },
] as const;

/** Boards searched by radar/boards.py: every role once a day. Settings keeps the ones switched off in boards.off. */
export const BOARDS = ["foundit", "shine", "apna", "internshala", "iimjobs", "hirist", "himalayas", "amazon"];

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

/** Searches per source and how many run a day (same numbers as plan.coverage in the scanner), plus a rough
 *  estimate of postings scanned a day. */
export function coverage(s: UniversalSearch, cfg: SearchConfig, scale = false) {
  const n = terms(s).length;
  const india = s.locations.filter((l) => l.country === "India");
  const all = n * s.locations.length;
  const nIndia = n * india.length;
  const b = (k: keyof typeof DEFAULT_BUDGET) => {
    const own = (cfg[k] as { daily?: number } | undefined)?.daily;
    return Number(own ?? (scale && k in SCALE_BUDGET ? SCALE_BUDGET[k as keyof typeof SCALE_BUDGET] : DEFAULT_BUDGET[k]));
  };
  const row = (searches: number, budget: number, runs = 1, repeat = false) => {
    const perDay = repeat ? budget * runs : Math.min(searches, budget * runs);
    return { searches, perDay, days: searches ? Math.ceil(searches / Math.max(1, Math.min(searches, budget * runs))) : 0 };
  };
  const wide = scale && india.some((l) => !l.city) ? n : 0; // every term once a day across India, several hundred results deep
  const asks = wide ? 48 : 0; // Indeed postings that say where to write (CONTACT in plan.py)
  const jobspy = row(all, b("jobspy"), 1, scale);
  jobspy.perDay += wide + asks;
  const boardsOn = cfg.boards?.enabled !== false && india.length ? BOARDS.filter((k) => !(cfg.boards?.off ?? []).includes(k)) : [];
  const boardTerms = (k: string) => (k === "amazon" ? Math.min(n, 12) : k === "hirist" ? Math.min(n, 25) : n);
  const onBoards = boardsOn.reduce((a, k) => a + boardTerms(k), 0);
  const res = {
    jsearch: row(all, b("jsearch")),
    jobspy,
    naukri: row(nIndia, b("naukri")),
    adzuna: row(nIndia, b("adzuna"), scale ? 24 : 8),
    boards: { searches: onBoards, perDay: onBoards, days: onBoards ? 1 : 0 },
  };
  // rough yield: postings a site search returns on average
  const sites = cfg.jobspy?.sites ?? ["indeed", "linkedin"];
  const w = s.locations.reduce((a, l) => a + (l.weight ?? 1), 0) || 1;
  const indiaShare = india.reduce((a, l) => a + (l.weight ?? 1), 0) / w;
  const per = Math.min(cfg.jobspy?.results_per_search ?? (scale ? 50 : 40), 50) * 0.45;
  const indiaSites = sites.filter((x) => x !== "bayt").length;
  const gulfSites = sites.filter((x) => x !== "naukri").length;
  const jobspyOn = cfg.jobspy?.enabled !== false;
  const near = jobspy.perDay - wide - asks;
  const extra = scale && sites.includes("linkedin") ? Math.max(0, near - LINKEDIN) : 0; // those go to the other sites only
  const est = Math.round(
    (jobspyOn ? ((near - extra) * (indiaShare * indiaSites + (1 - indiaShare) * gulfSites) + extra * Math.max(0, indiaSites - 1)) * per + wide * 330 + asks * 200 : 0)
    + boardsOn.reduce((a, k) => a + boardTerms(k) * (BOARD_YIELD[k] ?? 0), 0) + (cfg.careers?.enabled !== false && india.length ? 9000 : 0)
    + (cfg.adzuna?.enabled !== false ? res.adzuna.perDay * 6 : 0)
    + (cfg.naukri?.enabled !== false ? res.naukri.perDay * (cfg.naukri?.max_jobs ?? 25) : 0)
    + (cfg.jsearch?.enabled !== false ? res.jsearch.perDay * 10 : 0) + 200);
  return { ...res, estimate: est };
}
