import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { aiConfigured } from "@/lib/gemini";
import { MockInterview } from "./mock-interview";

export const metadata = { title: "Mock interview" };

export default async function InterviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const [{ data: job }, { data: kit }] = await Promise.all([
    supabase.from("jobs").select("id,title,company").eq("id", id).maybeSingle(),
    supabase.from("apply_kits").select("interview_questions").eq("job_id", id).maybeSingle(),
  ]);
  if (!job) notFound();
  const kitQuestions = ((kit?.interview_questions ?? []) as { q: string }[]).map((q) => q.q).filter(Boolean);

  return (
    <div className="space-y-6">
      <Link href={`/jobs/${id}`} className="inline-block px-1 pt-2 text-sm text-muted hover:text-ink">Back to job</Link>
      <header className="px-1">
        <p className="text-sm text-muted">{job.company || "Practice"}</p>
        <h1 className="reveal hero-text font-display text-[2.8rem] leading-[1.02] md:text-[4rem]">Mock interview, <em>{job.title}</em></h1>
        <p className="mt-2 max-w-2xl text-muted">Answer out loud or type. After each answer the AI grades it like the hiring manager would and shows a stronger version.</p>
      </header>
      <MockInterview jobId={id} kitQuestions={kitQuestions} aiReady={aiConfigured()} />
    </div>
  );
}
