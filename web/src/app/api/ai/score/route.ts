import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/db/server";
import { isUuid } from "@/lib/safe";
import { SCORE_PROMPT, generateJson, profileText } from "@/lib/gemini";

export const maxDuration = 120;
const MAX = 8; // one AI call per request keeps each request well inside the time limit

type ScoreItem = {
  i: number; score: number; reason?: string; summary?: string; matched?: string[]; missing?: string[];
  nationality_restricted?: boolean; min_experience?: number | null; salary?: string;
};

/** Body: { ids: string[] } to score specific jobs, or { mode: "unscored" | "recent" } for a batch. */
export async function POST(req: Request) {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { supabase } = auth;
  const body = (await req.json().catch(() => null)) ?? {};
  const ids = Array.isArray(body.ids) ? body.ids.filter(isUuid).slice(0, MAX) : [];

  let q = supabase.from("jobs").select("id,title,company,location,description").neq("status", "hidden");
  if (Array.isArray(body.ids) && body.ids.length) {
    if (!ids.length) return NextResponse.json({ error: "Bad request." }, { status: 400 });
    q = q.in("id", ids);
  }
  else if (body.mode === "unscored") q = q.is("ai_score", null).order("found_at", { ascending: false }).limit(MAX);
  else q = q.in("status", ["new", "saved"]).order("found_at", { ascending: false }).limit(MAX);
  const [{ data: jobs }, { data: profile }] = await Promise.all([q, supabase.from("profile").select("*").eq("id", 1).maybeSingle()]);
  if (!jobs?.length) return NextResponse.json({ scored: 0, remaining: 0 });

  let scored = 0;
  try {
    for (let b = 0; b < jobs.length; b += 8) {
      const batch = jobs.slice(b, b + 8);
      const listing = batch.map((j, i) =>
        `[${i}] ${j.title} | ${j.company} | ${j.location}\n${(j.description || "(no description; judge from title)").slice(0, 1800)}`).join("\n\n");
      const items = await generateJson<ScoreItem[]>([{ text: SCORE_PROMPT.replace("{profile}", profileText(profile)).replace("{jobs}", listing) }], 0.2);
      for (const it of Array.isArray(items) ? items : []) {
        const job = batch[Number(it.i)];
        if (!job) continue;
        await supabase.from("jobs").update({
          ai_score: Math.max(0, Math.min(100, Math.round(Number(it.score) || 0))),
          ai_reason: it.reason?.slice(0, 300) ?? null,
          ai_summary: it.summary?.slice(0, 300) ?? null,
          matched_skills: (it.matched ?? []).slice(0, 5),
          missing_skills: (it.missing ?? []).slice(0, 5),
          nationality_restricted: Boolean(it.nationality_restricted),
          min_experience: typeof it.min_experience === "number" ? Math.round(it.min_experience) : null,
          ai_salary: it.salary ? String(it.salary).slice(0, 60) : null,
        }).eq("id", job.id);
        scored++;
      }
    }
  } catch (e) {
    if (!scored) return NextResponse.json({ error: e instanceof Error ? e.message : "AI failed." }, { status: 502 });
  }
  const { count } = await supabase.from("jobs").select("id", { count: "exact", head: true }).is("ai_score", null).neq("status", "hidden");
  return NextResponse.json({ scored, remaining: count ?? 0 });
}
