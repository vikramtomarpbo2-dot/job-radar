export type Ats = "greenhouse" | "lever" | "ashby" | "workable" | "smartrecruiters";
export const ATS_LABEL: Record<Ats, string> = {
  greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby", workable: "Workable", smartrecruiters: "SmartRecruiters",
};

/** Works out the job board from a careers URL, e.g. https://jobs.lever.co/acme → lever / acme. */
export function detectAts(input: string): { ats: Ats; slug: string } | null {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`); } catch { return null; }
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split("/").filter(Boolean);
  const first = parts[0] ?? "";
  if (/(^|\.)greenhouse\.io$/.test(host)) {
    const q = u.searchParams.get("for");
    if (q) return { ats: "greenhouse", slug: q };
    const slug = parts[0] === "embed" ? u.searchParams.get("for") ?? "" : first;
    return slug ? { ats: "greenhouse", slug } : null;
  }
  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") return first ? { ats: "lever", slug: first } : null;
  if (host === "jobs.ashbyhq.com") return first ? { ats: "ashby", slug: first } : null;
  if (host === "apply.workable.com") return first && first !== "j" ? { ats: "workable", slug: first } : null;
  if (host.endsWith(".workable.com") && host !== "www.workable.com") return { ats: "workable", slug: host.split(".")[0] };
  if (/(^|\.)smartrecruiters\.com$/.test(host)) return first ? { ats: "smartrecruiters", slug: first } : null;
  return null;
}

export function atsApi(ats: Ats, slug: string): string {
  const s = encodeURIComponent(slug);
  return {
    greenhouse: `https://boards-api.greenhouse.io/v1/boards/${s}/jobs`,
    lever: `https://api.lever.co/v0/postings/${s}?mode=json`,
    ashby: `https://api.ashbyhq.com/posting-api/job-board/${s}`,
    workable: `https://apply.workable.com/api/v1/widget/accounts/${s}`,
    smartrecruiters: `https://api.smartrecruiters.com/v1/companies/${s}/postings`,
  }[ats];
}

export function countJobs(ats: Ats, data: unknown): number {
  const d = data as Record<string, unknown>;
  if (ats === "lever") return Array.isArray(data) ? data.length : 0;
  if (ats === "smartrecruiters") return Number(d.totalFound ?? (Array.isArray(d.content) ? d.content.length : 0));
  const list = d.jobs;
  return Array.isArray(list) ? list.length : 0;
}
