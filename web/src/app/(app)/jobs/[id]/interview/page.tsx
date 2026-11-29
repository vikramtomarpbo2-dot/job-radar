import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { aiConfigured } from "@/lib/gemini";
import { ArrowLeft, Mic } from "lucide-react";
import { PageHeader, btn } from "@/components/ui";
import { cn } from "@/lib/format";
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
      <Link href={`/jobs/${id}`} className={cn(btn.base, btn.soft, "py-2 text-sm")}><ArrowLeft size={15} /> Back to job</Link>
      <PageHeader icon={<Mic size={22} />} title={<>Mock interview <span className="text-pop">{job.title}</span></>}
        sub={<>{job.company ? <span className="font-semibold text-ink">{job.company}. </span> : null}Answer out loud or type. After each answer the AI grades it like the hiring manager would and shows a stronger version.</>} />
      <MockInterview jobId={id} kitQuestions={kitQuestions} aiReady={aiConfigured()} />
    </div>
  );
}
