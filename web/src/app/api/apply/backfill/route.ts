import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/db/server";
import { AiError, generateJson, profileText } from "@/lib/gemini";
import { eligibleJobs, recruiterEmail, usedToday, type ApplyCfg } from "@/lib/autoapply";
import type { SearchConfig } from "@/lib/types";

export const maxDuration = 120;
const PER_CALL = 1; // the button calls again until nothing is left, so each request stays under Amplify's 25 seconds

/** Drafts application emails for jobs already in the app that fit (the scanner adds a CV made for the job when it sends). "Send automatically" queues them for the next scan to send; other modes leave drafts to review. */
export async function POST() {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { supabase } = auth;

  const [{ data: st }, { data: profile }] = await Promise.all([
    supabase.from("settings").select("apply_mode,config").eq("id", 1).maybeSingle(),
    supabase.from("profile").select("*").eq("id", 1).maybeSingle(),
  ]);
  const cfg = ((st?.config as { apply?: ApplyCfg } | null)?.apply ?? {}) as ApplyCfg;
  const auto = st?.apply_mode === "full_auto";
  const room = (cfg.daily_cap ?? 5) - (await usedToday(supabase));
  const eligible = await eligibleJobs(supabase, cfg);
  if (room <= 0) return NextResponse.json({ queued: 0, remaining: eligible.length, capped: true, done: true });

  const away = (st?.config as SearchConfig | null)?.replies?.based_in ?? "Oman";
  const notice = (profile?.autofill as { notice_days?: number | string } | null)?.notice_days;
  const practical = `currently working in ${away}${notice === undefined || notice === "" ? "" : Number(notice) === 0
    ? ", can join immediately" : `, can join within ${notice} days`}, available for an online interview on any working day`;
  let queued = 0;
  for (const j of eligible.slice(0, Math.min(PER_CALL, room))) {
    const to = recruiterEmail(j.emails)!;
    let subject = "", body = "";
    try {
      const d = await generateJson<{ subject: string; body: string }>([{ text: prompt(j, profileText(profile), profile?.full_name, practical) }], 0.5);
      subject = String(d.subject ?? "").trim().slice(0, 200);
      body = String(d.body ?? "").trim();
    } catch (e) {
      if (queued) break;
      return NextResponse.json({ error: e instanceof AiError ? e.message : "Couldn't draft the email." }, { status: 502 });
    }
    if (!subject || body.length < 60) continue;
    const now = new Date().toISOString();
    const { error } = await supabase.from("outbox").insert({
      job_id: j.id, to_email: to, subject, body,
      state: auto ? "approved" : "draft", mode: auto ? "auto" : "review", approved_at: auto ? now : null,
    });
    if (error) continue; // already drafted by a scan running at the same time
    await supabase.from("apply_kits").upsert({ job_id: j.id, email_subject: subject, email_body: body }, { onConflict: "job_id" });
    queued++;
  }
  const left = Math.max(0, Math.min(eligible.length - queued, room - queued));
  if (queued) {
    await supabase.from("notifications").insert({ category: "applications", kind: auto ? "auto_queued" : "draft_ready", priority: "normal",
      title: auto ? `${queued} application${queued === 1 ? "" : "s"} queued` : `${queued} application email${queued === 1 ? "" : "s"} drafted`,
      body: auto ? "They go out from your Gmail with the next hourly scan." : "Review each one on its job page, then press Send.", href: "/settings" });
  }
  return NextResponse.json({ queued, remaining: left, capped: room - queued <= 0 && eligible.length > queued, done: left === 0 || queued === 0 });
}

function prompt(j: { title: string; company: string; location: string; ai_reason: string | null; matched_skills: string[]; description: string },
  profile: string, name: string | null | undefined, practical: string) {
  return `You are an expert career coach. Write the application email this candidate sends to the recruiter.
Plain, confident English. Never invent experience, employers, degrees or numbers the profile doesn't support.

CANDIDATE
${profile}

JOB
Title: ${j.title}
Company: ${j.company || "the company"}
Location: ${j.location}
Why it fits: ${j.ai_reason ?? ""}  Matched skills: ${(j.matched_skills ?? []).join(", ")}
Description:
${(j.description ?? "").slice(0, 5000) || "(none)"}

Return JSON: {"subject": "<subject line, max 12 words, includes the job title>",
 "body": "<email body, 110-160 words: greeting, why this role, 2 concrete matching strengths, one sentence saying the
 candidate is ${practical}, mentions the CV is attached, polite close, sign-off with the candidate's name${name ? ` (${name})` : ""}>"}`;
}
