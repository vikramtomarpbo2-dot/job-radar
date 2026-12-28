import { shows, wanted } from "@/lib/keywords";
import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/db/server";
import { isUuid } from "@/lib/safe";
import { generateJson, profileText } from "@/lib/gemini";
import type { TailoredCv } from "@/lib/types";

export const maxDuration = 120;

const RULES = `Write in clear, confident, plain English. Never invent employers, job titles, dates, degrees, certificates or
numbers that the candidate's profile/CV doesn't support. Where a detail is missing, write around it.`;

const PROMPTS = {
  cv: `Rewrite the candidate's CV for this one job so it passes ATS keyword screening and reads well to a recruiter.
Keep every fact true to the CV. Reorder and reword experience bullets to lead with what this job wants, use the job's
keywords where honest, and quantify only with numbers already in the CV.
Return JSON: {"name": "", "headline": "<role-targeted headline, max 12 words>",
 "contact": {"email": "", "phone": "", "location": "", "linkedin": ""},
 "summary": "<3-4 sentence profile aimed at this job>", "skills": [<10-16 skills, job-relevant first>],
 "experience": [{"role": "", "company": "", "period": "", "bullets": [<3-6 achievement bullets, each under 28 words>]}],
 "education": [{"degree": "", "school": "", "year": ""}], "certifications": [<from the CV only>]}`,
  outreach: `Write LinkedIn outreach for this job.
Return JSON: {"connection_note": "<connection request note to a recruiter at the company, max 280 characters>",
 "recruiter_message": "<message to the recruiter after connecting, 80-120 words, mentions the role and 2 matching strengths, asks for a short call or the right contact>",
 "referral_request": "<message to an employee asking for a referral, 70-110 words, warm and specific, easy to say yes to>"}`,
  followup: `The candidate applied to this job about a week ago and has heard nothing.
Return JSON: {"subject": "<follow-up email subject, max 10 words>",
 "body": "<polite follow-up email, 70-110 words: restate interest, one strong matching point, offer more info, sign off with the candidate's name>"}`,
  form: `Prepare answers the candidate can paste into this job's online application form (Greenhouse, Lever, Workable,
company portals). Answer these standard questions plus any custom questions listed. Use first person.
Standard: "Why do you want to work here?", "Why are you a good fit for this role?", "Describe a relevant achievement",
"What are your salary expectations?" (give a sensible range in local currency for the role and location, or say open
to discussion), "What is your notice period / when can you start?" (use the CV if stated, else "Available with standard notice"),
"Are you willing to relocate?", "Do you require visa sponsorship?" (answer from the CV if known, else leave a short placeholder in [brackets]),
"Anything else you'd like us to know?".
Return JSON: {"answers": [{"question": "", "answer": "<40-120 words, or one line for factual questions>"}]}`,
} as const;
type Kind = keyof typeof PROMPTS;

export async function POST(req: Request) {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { supabase } = auth;
  const { jobId, kind, questions } = (await req.json().catch(() => null)) ?? {};
  if (!isUuid(jobId) || !Object.hasOwn(PROMPTS, String(kind))) return NextResponse.json({ error: "Bad request." }, { status: 400 });

  const [{ data: job }, { data: profile }] = await Promise.all([
    supabase.from("jobs").select("title,company,location,description,matched_skills,missing_skills,applied_at").eq("id", jobId).maybeSingle(),
    supabase.from("profile").select("*").eq("id", 1).maybeSingle(),
  ]);
  if (!job) return NextResponse.json({ error: "Job not found." }, { status: 404 });
  if (kind === "cv" && !profile?.cv_text) return NextResponse.json({ error: "Upload your CV on the Profile page first." }, { status: 400 });

  const extra = kind === "form" && typeof questions === "string" && questions.trim()
    ? `\nCustom questions from the form:\n${questions.slice(0, 2000)}` : "";
  const own = `${profile?.cv_text ?? ""} ${profile?.summary ?? ""} ${(profile?.skills ?? []).join(", ")}`;
  const words = kind === "cv" ? wanted(`${job.title}\n${job.description ?? ""}`).filter((x) => shows(own, x)) : [];
  const keywords = words.length ? `\nThe posting asks for these and the CV shows them, so the new CV must name each one: ${words.join(", ")}.` : "";
  const prompt = `You are an expert career coach helping one candidate apply to one job. ${RULES}

CANDIDATE
${profileText(profile)}

JOB
Title: ${job.title}
Company: ${job.company}
Location: ${job.location}
Matched skills: ${(job.matched_skills ?? []).join(", ")} | Gaps: ${(job.missing_skills ?? []).join(", ")}
Description:
${(job.description ?? "").slice(0, 6000) || "(no description, use the title and company)"}

TASK
${PROMPTS[kind as Kind]}${keywords}${extra}`;

  try {
    const out = await generateJson<Record<string, unknown>>([{ text: prompt }], 0.5);
    let patch: Record<string, unknown>;
    if (kind === "cv") {
      const c = out as unknown as TailoredCv;
      patch = { tailored_cv: {
        name: String(c.name || profile?.full_name || ""), headline: String(c.headline ?? ""),
        contact: { email: c.contact?.email || profile?.email || "", phone: c.contact?.phone || profile?.phone || "",
          location: c.contact?.location || profile?.location || "", linkedin: c.contact?.linkedin || profile?.linkedin || "" },
        summary: String(c.summary ?? ""), skills: (c.skills ?? []).map(String).slice(0, 18),
        experience: (c.experience ?? []).slice(0, 8).map((e) => ({ role: String(e.role ?? ""), company: String(e.company ?? ""),
          period: String(e.period ?? ""), bullets: (e.bullets ?? []).map(String).slice(0, 7) })),
        education: (c.education ?? []).slice(0, 5).map((e) => ({ degree: String(e.degree ?? ""), school: String(e.school ?? ""), year: String(e.year ?? "") })),
        certifications: (c.certifications ?? []).map(String).slice(0, 10),
      } };
    } else if (kind === "outreach") {
      patch = { outreach: { connection_note: String(out.connection_note ?? "").slice(0, 300),
        recruiter_message: String(out.recruiter_message ?? ""), referral_request: String(out.referral_request ?? "") } };
    } else if (kind === "followup") {
      patch = { followup: { subject: String(out.subject ?? ""), body: String(out.body ?? "") } };
    } else {
      const answers = Array.isArray(out.answers) ? out.answers : [];
      patch = { form_answers: answers.slice(0, 20).map((a: { question?: string; answer?: string }) =>
        ({ question: String(a.question ?? ""), answer: String(a.answer ?? "") })) };
    }
    const { data: existing } = await supabase.from("apply_kits").select("job_id").eq("job_id", jobId).maybeSingle();
    const { data, error } = existing
      ? await supabase.from("apply_kits").update(patch).eq("job_id", jobId).select().single()
      : await supabase.from("apply_kits").insert({ job_id: jobId, ...patch }).select().single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ kit: data });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "AI failed." }, { status: 502 });
  }
}
