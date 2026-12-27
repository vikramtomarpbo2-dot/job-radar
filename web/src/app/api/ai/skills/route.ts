import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/db/server";
import { generateJson, profileText } from "@/lib/gemini";
import { topGaps } from "@/lib/insights";

export const maxDuration = 120;

export type SkillPlan = {
  headline: string;
  skills: { skill: string; why: string; steps: string[]; resources: { name: string; provider: string; free: boolean }[]; weeks: number; proof: string }[];
  schedule: { week: number; focus: string; tasks: string[] }[];
};

export async function POST() {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { supabase } = auth;
  const [{ data: jobs }, { data: profile }] = await Promise.all([
    supabase.from("jobs").select("missing_skills,ai_score,title").neq("status", "hidden").gte("ai_score", 50).limit(1000),
    supabase.from("profile").select("*").eq("id", 1).maybeSingle(),
  ]);
  const gaps = topGaps(jobs ?? [], 8);
  if (!gaps.length) return NextResponse.json({ error: "No skill gaps yet. Score more jobs first." }, { status: 400 });
  const titles = [...new Set((jobs ?? []).map((j) => j.title))].slice(0, 15).join("; ");

  try {
    const p = await generateJson<SkillPlan>([{ text: `You are a career coach. The candidate below keeps missing these requirements in jobs they match:
${gaps.map((g) => `- ${g.name} (asked for in ${g.n} jobs)`).join("\n")}
Roles they target: ${titles}

CANDIDATE
${profileText(profile)}

Build a practical 6-week upskilling plan that closes the 4-5 gaps that matter most for these roles. Prefer free or low-cost,
well-known resources (Coursera, edX, LinkedIn Learning, YouTube channels, vendor academies, ASQ/IASSC/PMI, NPTEL). Name real
courses or certificates only; do not write URLs.
Return JSON: {"headline": "<one sentence on the biggest lever>",
 "skills": [{"skill": "", "why": "<why employers ask for it, 1 sentence>", "steps": [<3 concrete steps>],
   "resources": [{"name": "<course/cert/book>", "provider": "", "free": <true|false>}], "weeks": <1-6>,
   "proof": "<a small project or certificate to show it on the CV>"}],
 "schedule": [{"week": 1, "focus": "", "tasks": [<2-4 tasks>]}]}` }], 0.5, { seconds: 105 });
    const plan: SkillPlan = {
      headline: String(p.headline ?? ""),
      skills: (p.skills ?? []).slice(0, 6).map((s) => ({ skill: String(s.skill ?? ""), why: String(s.why ?? ""),
        steps: (s.steps ?? []).map(String).slice(0, 4), weeks: Number(s.weeks) || 2, proof: String(s.proof ?? ""),
        resources: (s.resources ?? []).slice(0, 4).map((r) => ({ name: String(r.name ?? ""), provider: String(r.provider ?? ""), free: Boolean(r.free) })) })),
      schedule: (p.schedule ?? []).slice(0, 8).map((w, i) => ({ week: Number(w.week) || i + 1, focus: String(w.focus ?? ""), tasks: (w.tasks ?? []).map(String).slice(0, 5) })),
    };
    const { error } = await supabase.from("insights").upsert({ id: 1, skill_plan: plan, updated_at: new Date().toISOString() });
    if (error) throw new Error(error.message);
    return NextResponse.json({ plan });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "AI failed." }, { status: 502 });
  }
}
