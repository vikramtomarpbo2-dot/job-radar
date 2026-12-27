import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/db/server";
import { isUuid } from "@/lib/safe";
import { AiError, generateJson, profileText } from "@/lib/gemini";

export const maxDuration = 120;

type KitAnswer = {
  email_subject: string;
  email_body: string;
  cover_letter: string;
  cv_bullets: string[];
  interview_questions: { q: string; tip: string }[];
  company_brief: string;
};

export async function POST(req: Request) {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { supabase } = auth;
  const { jobId } = (await req.json().catch(() => null)) ?? {};
  if (!isUuid(jobId)) return NextResponse.json({ error: "Missing job." }, { status: 400 });

  const [{ data: job }, { data: profile }] = await Promise.all([
    supabase.from("jobs").select("title,company,location,description,ai_reason,matched_skills,missing_skills").eq("id", jobId).maybeSingle(),
    supabase.from("profile").select("*").eq("id", 1).maybeSingle(),
  ]);
  if (!job) return NextResponse.json({ error: "Job not found." }, { status: 404 });

  const prompt = `You are an expert career coach helping one candidate apply to one job. Write in clear, confident,
plain English. Never invent experience, employers, degrees or numbers the candidate's profile doesn't support; where a
detail is missing, write around it. Use the candidate's real name from the profile in sign-offs, or leave "[Your name]".

CANDIDATE
${profileText(profile)}

JOB
Title: ${job.title}
Company: ${job.company}
Location: ${job.location}
Fit notes: ${job.ai_reason ?? ""} Matched: ${(job.matched_skills ?? []).join(", ")} Gaps: ${(job.missing_skills ?? []).join(", ")}
Description:
${(job.description ?? "").slice(0, 6000) || "(no description, use the title and company)"}

Return JSON:
{"email_subject": "<application email subject, max 12 words>",
 "email_body": "<short email to the recruiter, 110-160 words, mentions the CV is attached, ends with a sign-off>",
 "cover_letter": "<cover letter, 230-320 words, 3-4 paragraphs, specific to this job>",
 "cv_bullets": [<5 achievement-style CV bullets rewritten to match this job's keywords, each under 30 words>],
 "interview_questions": [<6 objects {"q": "<likely interview question>", "tip": "<how this candidate should answer, 1-2 sentences>"}>],
 "company_brief": "<what this company does and what to research before applying, 60-110 words; say if you're unsure>"}`;

  try {
    const k = await generateJson<KitAnswer>([{ text: prompt }], 0.6);
    const row = {
      job_id: jobId,
      email_subject: String(k.email_subject ?? ""),
      email_body: String(k.email_body ?? ""),
      cover_letter: String(k.cover_letter ?? ""),
      cv_bullets: (k.cv_bullets ?? []).map(String).slice(0, 8),
      interview_questions: (k.interview_questions ?? []).slice(0, 8).map((q) => ({ q: String(q.q ?? ""), tip: String(q.tip ?? "") })),
      company_brief: String(k.company_brief ?? ""),
      created_at: new Date().toISOString(),
    };
    const { data, error } = await supabase.from("apply_kits").upsert(row).select().single();
    if (error) throw new AiError(error.message);
    return NextResponse.json({ kit: data });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "AI failed." }, { status: 502 });
  }
}
