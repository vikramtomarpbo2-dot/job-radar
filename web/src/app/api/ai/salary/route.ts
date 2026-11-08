import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/supabase/server";
import { generateJson } from "@/lib/gemini";

export const maxDuration = 60;
const BATCH = 20;

/** Estimates pay for jobs that have none yet. Call repeatedly until remaining is 0. */
export async function POST() {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { supabase } = auth;
  const { data: jobs } = await supabase.from("jobs").select("id,title,company,location,country,salary,description,min_experience")
    .is("ai_salary", null).neq("status", "hidden").order("ai_score", { ascending: false, nullsFirst: false }).limit(BATCH);
  if (!jobs?.length) return NextResponse.json({ done: 0, remaining: 0 });

  const listing = jobs.map((j, i) => `[${i}] ${j.title} | ${j.company} | ${j.location}, ${j.country} | min exp: ${j.min_experience ?? "?"}` +
    ` | stated pay: ${j.salary || "none"}\n${(j.description ?? "").slice(0, 500)}`).join("\n\n");
  try {
    const items = await generateJson<{ i: number; salary: string }[]>([{ text: `You are a compensation analyst for the Gulf and India job markets.
For each job give the monthly or yearly pay in local currency. If the posting states pay, repeat it. Otherwise estimate a
realistic range for that role, seniority and city and prefix it with ~ (examples: "~OMR 600-900/month", "~AED 9,000-13,000/month", "~INR 5-8 LPA").
Return a JSON array: [{"i": <job number>, "salary": "<pay>"}]

JOBS
${listing}` }], 0.2);
    let done = 0;
    for (const it of Array.isArray(items) ? items : []) {
      const job = jobs[Number(it.i)];
      if (!job || !it.salary) continue;
      await supabase.from("jobs").update({ ai_salary: String(it.salary).slice(0, 60) }).eq("id", job.id);
      done++;
    }
    const { count } = await supabase.from("jobs").select("id", { count: "exact", head: true }).is("ai_salary", null).neq("status", "hidden");
    return NextResponse.json({ done, remaining: done ? count ?? 0 : 0 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "AI failed." }, { status: 502 });
  }
}
