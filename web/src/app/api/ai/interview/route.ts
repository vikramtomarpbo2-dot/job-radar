import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/db/server";
import { isUuid } from "@/lib/safe";
import { generateJson, profileText } from "@/lib/gemini";

export const maxDuration = 60;

export type Feedback = { score: number; verdict: string; strengths: string[]; improve: string[]; better_answer: string };

/** { jobId, action: "start" } → { questions } · { jobId, action: "grade", question, answer } → { feedback } */
export async function POST(req: Request) {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { supabase } = auth;
  const { jobId, action, question, answer } = (await req.json().catch(() => null)) ?? {};
  if (!isUuid(jobId)) return NextResponse.json({ error: "Missing job." }, { status: 400 });

  const [{ data: job }, { data: profile }] = await Promise.all([
    supabase.from("jobs").select("title,company,location,description,missing_skills").eq("id", jobId).maybeSingle(),
    supabase.from("profile").select("*").eq("id", 1).maybeSingle(),
  ]);
  if (!job) return NextResponse.json({ error: "Job not found." }, { status: 404 });
  const context = `CANDIDATE\n${profileText(profile)}\n\nJOB\n${job.title} at ${job.company || "the company"} (${job.location})\n${(job.description ?? "").slice(0, 4000)}`;

  try {
    if (action === "start") {
      const out = await generateJson<{ questions: string[] }>([{ text: `You are the hiring manager interviewing this candidate for this job.
${context}

Write 6 interview questions in the order a real interview would ask them: 1 warm-up about their background, 2 technical or
role-specific, 2 behavioural (STAR style), 1 about a gap they have (${(job.missing_skills ?? []).join(", ") || "anything the job needs that the CV lacks"}).
Return JSON: {"questions": ["...", "..."]}` }], 0.7);
      const questions = (out.questions ?? []).map(String).filter(Boolean).slice(0, 8);
      if (!questions.length) throw new Error("No questions came back. Try again.");
      return NextResponse.json({ questions });
    }
    if (action === "grade") {
      if (!question || !String(answer ?? "").trim()) return NextResponse.json({ error: "Write or say an answer first." }, { status: 400 });
      const f = await generateJson<Feedback>([{ text: `You are a sharp but encouraging interview coach. The candidate is practising for this job.
${context}

QUESTION: ${String(question).slice(0, 500)}
CANDIDATE'S ANSWER: ${String(answer).slice(0, 4000)}

Grade the answer like the hiring manager would. Return JSON:
{"score": <1-10>, "verdict": "<one sentence overall>", "strengths": [<1-3 short points>], "improve": [<1-3 specific fixes>],
 "better_answer": "<a stronger version of their answer in first person, 90-150 words, using only facts from their CV and answer>"}` }], 0.4);
      return NextResponse.json({ feedback: {
        score: Math.max(1, Math.min(10, Math.round(Number(f.score) || 1))), verdict: String(f.verdict ?? ""),
        strengths: (f.strengths ?? []).map(String).slice(0, 3), improve: (f.improve ?? []).map(String).slice(0, 3),
        better_answer: String(f.better_answer ?? ""),
      } });
    }
    return NextResponse.json({ error: "Bad request." }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "AI failed." }, { status: 502 });
  }
}
