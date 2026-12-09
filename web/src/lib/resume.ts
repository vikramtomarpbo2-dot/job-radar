import type { Profile } from "./types";

export type Check = { label: string; ok: boolean; tip: string };
export type Health = { score: number; checks: Check[]; coverage: number; missing: string[]; present: string[] };

/** CV health and an ATS-style keyword score: how complete the profile is, and how many of the skills your best
 *  matches ask for appear in your skills or CV text. */
export function resumeHealth(p: Profile | null, demand: { skill: string; n: number }[]): Health {
  const text = `${(p?.skills ?? []).join(" ")} ${p?.cv_text ?? ""} ${p?.summary ?? ""}`.toLowerCase();
  const top = demand.slice(0, 12);
  const present = top.filter((d) => text.includes(d.skill.toLowerCase())).map((d) => d.skill);
  const missing = top.filter((d) => !text.includes(d.skill.toLowerCase())).map((d) => d.skill);
  const coverage = top.length ? present.length / top.length : 0;
  const checks: (Check & { w: number })[] = [
    { label: "CV uploaded", ok: Boolean(p?.cv_path), tip: "Upload your CV on Profile so the AI can read it.", w: 20 },
    { label: "Professional summary", ok: (p?.summary ?? "").trim().length >= 120, tip: "Write 3-4 lines on what you do and your best result.", w: 15 },
    { label: "Headline", ok: Boolean(p?.headline?.trim()), tip: "Add a headline like “Continuous Improvement Engineer”.", w: 5 },
    { label: "8 or more skills", ok: (p?.skills?.length ?? 0) >= 8, tip: "List the tools and methods you actually use.", w: 15 },
    { label: "Years of experience", ok: p?.experience_years != null, tip: "Set your years of experience.", w: 5 },
    { label: "Email and phone", ok: Boolean(p?.email && p?.phone), tip: "Recruiters need both to reach you.", w: 10 },
    { label: "LinkedIn", ok: Boolean(p?.linkedin), tip: "Add your LinkedIn URL.", w: 5 },
  ];
  const score = Math.round(checks.reduce((a, c) => a + (c.ok ? c.w : 0), 0) + 25 * (top.length ? coverage : 0.5));
  return { score: Math.min(100, score), checks: checks.map((c) => ({ label: c.label, ok: c.ok, tip: c.tip })), coverage, missing, present };
}
