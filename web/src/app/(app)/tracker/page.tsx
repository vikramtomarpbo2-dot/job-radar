import { SquareKanban } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui";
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
      <PageHeader icon={<SquareKanban size={22} />} title="Tracker"
        sub={applied ? `${applied} applications, ${interviews} reached interview (${rate}%). Drag cards between columns.` : "Save a job or mark one as applied to start your pipeline."} />
      {/* eslint-disable-next-line react-hooks/purity -- server component, rendered per request */}
      <Board initial={jobs} now={Date.now()} />
    </div>
  );
}
