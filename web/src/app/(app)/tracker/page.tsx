import { SquareKanban } from "lucide-react";
import { createClient } from "@/lib/db/server";
import { PageHeader } from "@/components/ui";
import { num } from "@/lib/format";
import { PIPELINE, type Reply } from "@/lib/types";
import { Board, type BoardJob } from "./board";
import { BOARD_COLUMNS, PER_PAGE } from "./columns";
import { Replies, type ReplyRow } from "./replies";

export const metadata = { title: "Tracker" };

export default async function TrackerPage() {
  const supabase = await createClient();
  const [{ data: replyRows }, ...columns] = await Promise.all([
    supabase.from("replies")
      .select("id,job_id,from_email,subject,body,received_at,kind,summary,open_questions,state,answer,answered_at,jobs(title,company)")
      .not("kind", "in", "(auto,received)").order("received_at", { ascending: false }).limit(40),
    ...PIPELINE.map(({ status }) => supabase.from("jobs").select(BOARD_COLUMNS, { count: "exact" }).eq("status", status)
      .order("status_updated_at", { ascending: false, nullsFirst: false }).order("id").range(0, PER_PAGE - 1)),
  ]);
  const replies: ReplyRow[] = ((replyRows ?? []) as (Reply & { jobs: { title: string; company: string } | { title: string; company: string }[] | null })[])
    .map(({ jobs, ...r }) => { const j = Array.isArray(jobs) ? jobs[0] : jobs; return { ...r, title: j?.title ?? "", company: j?.company ?? "" }; })
    .sort((a, b) => Number(b.state === "needs_you") - Number(a.state === "needs_you"));
  const jobs = columns.flatMap((c) => (c.data ?? []) as unknown as BoardJob[]);
  const counts = Object.fromEntries(PIPELINE.map(({ status }, i) => [status, columns[i].count ?? 0]));
  const applied = counts.applied + counts.interview + counts.offer + counts.rejected;
  const interviews = counts.interview + counts.offer;
  const rate = applied ? Math.round((interviews / applied) * 1000) / 10 : 0;

  return (
    <div className="space-y-5">
      <PageHeader icon={<SquareKanban size={22} />} title="Tracker"
        sub={applied ? `${num(applied)} applications, ${num(interviews)} reached interview (${rate}%).` : "Save a job or mark one as applied to start your pipeline."} />
      {replies.length > 0 && <Replies initial={replies} />}
      {/* eslint-disable-next-line react-hooks/purity -- server component, rendered per request */}
      <Board initial={jobs} counts={counts} now={Date.now()} />
    </div>
  );
}
