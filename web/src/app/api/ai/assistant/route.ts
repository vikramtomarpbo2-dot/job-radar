import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/db/server";
import { AiError, generateJson, profileText } from "@/lib/gemini";
import { APP_NAME } from "@/lib/brand";
import { plain } from "@/lib/plain";

export const maxDuration = 60;

type Msg = { role: "user" | "assistant"; content: string };
type Answer = { reply: string; links?: { label: string; href: string }[] };

const PAGES = `App pages (use these for navigation help and links):
/ home: greeting, recommendations, progress, resume health
/jobs all jobs with filters; /jobs?view=cards swipe through new jobs one card at a time; /jobs?status=new&sort=new newest to review
/jobs/<id> one job: AI analysis, apply kit (email, cover letter, tailored CV, form answers, outreach, follow-up), contacts, interview date, notes
/jobs/<id>/interview mock interview practice
/tracker drag jobs between Saved, Applied, Interview, Offer, Closed
/insights funnel, market pay, skills employers ask for, learning plan
/usage what each job source and API used and how much is left
/notifications all notifications
/profile CV upload and profile the AI uses
/settings what and where to search, sources, auto-apply mode, alerts, WhatsApp, notification preferences`;

const ALLOWED = /^\/(?:$|jobs(?:\/[0-9a-f-]{36}(?:\/interview)?)?(?:\?[\w=&%-]*)?$|tracker$|insights$|usage$|notifications$|profile$|settings$)/;

export async function POST(req: Request) {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { supabase } = auth;
  const { messages, page } = ((await req.json().catch(() => null)) ?? {}) as { messages?: Msg[]; page?: string };
  const history = (Array.isArray(messages) ? messages : []).filter((m) => m && typeof m.content === "string").slice(-10);
  if (!history.length || history[history.length - 1].role !== "user") return NextResponse.json({ error: "Ask me something first." }, { status: 400 });

  const [{ data: profile }, { data: top }, { data: apps }, { data: st }, { data: gapsRows }, { count: unread }] = await Promise.all([
    supabase.from("profile").select("*").eq("id", 1).maybeSingle(),
    supabase.from("jobs").select("id,title,company,location,ai_score,found_at,salary,ai_salary")
      .in("status", ["new", "saved"]).eq("nationality_restricted", false).order("ai_score", { ascending: false, nullsFirst: false }).limit(10),
    supabase.from("jobs").select("id,title,company,status,applied_at,interview_at,status_updated_at")
      .in("status", ["saved", "applied", "interview", "offer", "rejected"]).order("status_updated_at", { ascending: false, nullsFirst: false }).limit(20),
    supabase.from("settings").select("apply_mode,config").eq("id", 1).maybeSingle(),
    supabase.from("jobs").select("missing_skills").gte("ai_score", 70).limit(300),
    supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null),
  ]);
  const gapCount = new Map<string, number>();
  for (const r of gapsRows ?? []) for (const s of (r.missing_skills as string[] | null) ?? []) gapCount.set(s.toLowerCase(), (gapCount.get(s.toLowerCase()) ?? 0) + 1);
  const gaps = [...gapCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([s, n]) => `${s} (${n} jobs)`).join(", ");
  const cfg = (st?.config ?? {}) as { search?: { roles?: string[]; skills?: string[]; locations?: { country: string; city: string }[] }; apply?: { min_score?: number; daily_cap?: number } };

  const context = `CANDIDATE PROFILE
${profileText(profile)}

SEARCH: roles ${(cfg.search?.roles ?? []).join(", ") || "not set"}; skills ${(cfg.search?.skills ?? []).join(", ") || "not set"};
locations ${(cfg.search?.locations ?? []).map((l) => l.city || l.country).join(", ") || "not set"}.
AUTO-APPLY: mode ${st?.apply_mode ?? "approve"}, min match ${cfg.apply?.min_score ?? 80}%, up to ${cfg.apply?.daily_cap ?? 5} a day.

BEST OPEN MATCHES (id | title | company | location | match | pay)
${(top ?? []).map((j) => `${j.id} | ${j.title} | ${j.company} | ${j.location} | ${j.ai_score ?? "?"}% | ${j.salary || j.ai_salary || "-"}`).join("\n") || "none yet"}

APPLICATIONS (id | title | company | status | applied | interview)
${(apps ?? []).map((j) => `${j.id} | ${j.title} | ${j.company} | ${j.status} | ${j.applied_at?.slice(0, 10) ?? "-"} | ${j.interview_at?.slice(0, 16) ?? "-"}`).join("\n") || "none yet"}

SKILLS STRONG MATCHES ASK FOR THAT THE CV LACKS: ${gaps || "none found"}
UNREAD NOTIFICATIONS: ${unread ?? 0}
CURRENT PAGE: ${String(page ?? "/").slice(0, 80)}`;

  const prompt = `You are Sky, the friendly mascot and assistant inside ${APP_NAME}, a personal job-search app for one person.
Be warm, upbeat and practical. Answer in plain English, under 130 words, short paragraphs or up to 5 bullets.
Use ONLY the data below for facts about their jobs and applications; never invent jobs, companies or numbers.
When you mention a job, say its title and company, and add a link to /jobs/<id>. For navigation questions, explain where to go
and link the page. Links are buttons under your answer: never write an id, a path or Markdown in the answer itself. For resume help, be specific to their CV and the skills gaps. For interview prep, give concrete questions
and tips for the role (and link /jobs/<id>/interview when a job fits).

${PAGES}

${context}

CONVERSATION
${history.map((m) => `${m.role === "user" ? "User" : "Sky"}: ${m.content.slice(0, 1500)}`).join("\n")}

Return JSON: {"reply": "<your answer>", "links": [{"label": "<2-5 words>", "href": "</path from the list above>"}]} with at most 4 links.`;

  try {
    const a = await generateJson<Answer>([{ text: prompt }], 0.5, { chat: true });
    const links = (a.links ?? []).filter((l) => l && typeof l.href === "string" && ALLOWED.test(l.href)).slice(0, 4)
      .map((l) => ({ label: String(l.label ?? "Open").slice(0, 40), href: l.href }));
    return NextResponse.json({ reply: plain(String(a.reply ?? "")) || "Sorry, I lost my train of thought. Try again?", links });
  } catch (e) {
    return NextResponse.json({ error: e instanceof AiError ? e.message : "The assistant is unavailable right now." }, { status: 502 });
  }
}
