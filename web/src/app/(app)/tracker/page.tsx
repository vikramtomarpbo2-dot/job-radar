import { createClient } from "@/lib/supabase/server";
import { Board, type BoardJob } from "./board";

export const metadata = { title: "Tracker" };

export default async function TrackerPage() {
  const supabase = await createClient();
  const { data } = await supabase.from("jobs")
    .select("id,title,company,location,country,ai_score,status,status_updated_at,applied_at,emails,interview_at")
    .in("status", ["saved", "applied", "interview", "offer", "rejected"])
    .order("status_updated_at", { ascending: false, nullsFirst: false });
  const jobs = (data ?? []) as BoardJob[];
  const applied = jobs.filter((j) => ["applied", "interview", "offer", "rejected"].includes(j.status)).length;
  const interviews = jobs.filter((j) => ["interview", "offer"].includes(j.status)).length;
  const rate = applied ? Math.round((interviews / applied) * 100) : 0;

  return (
    <div className="space-y-5">
      <header className="px-1 pt-2">
        <h1 className="reveal hero-text font-display text-[3.2rem] leading-none md:text-[4rem]">Tracker</h1>
        <p className="mt-1 text-muted">
          {applied ? `${applied} applications, ${interviews} reached interview (${rate}%)` : "Save a job or mark one as applied to start your pipeline."}
        </p>
      </header>
      {/* eslint-disable-next-line react-hooks/purity -- server component, rendered per request */}
      <Board initial={jobs} now={Date.now()} />
    </div>
  );
}
