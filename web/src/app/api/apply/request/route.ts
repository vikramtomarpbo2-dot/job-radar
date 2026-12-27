import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/db/server";
import { recruiterEmail } from "@/lib/autoapply";
import { isUuid, safeUrl } from "@/lib/safe";

/** "Apply to #1" from a phone notification: queues the job; the next scan writes and sends the application. */
export async function POST(req: Request) {
  const auth = await requireOwnerApi();
  if ("error" in auth) return NextResponse.json({ ok: false, message: "Open the app and sign in, then try again.", url: "/login" });
  const { supabase } = auth;
  const job_id = (await req.json().catch(() => null))?.job_id;
  if (!isUuid(job_id)) return NextResponse.json({ ok: false, message: "No job given." }, { status: 400 });
  const { data: job } = await supabase.from("jobs").select("id,title,company,url,emails").eq("id", job_id).maybeSingle();
  if (!job) return NextResponse.json({ ok: false, message: "That job is gone." }, { status: 404 });
  if (!recruiterEmail(job.emails as string[] | null)) {
    await supabase.from("jobs").update({ status: "saved" }).eq("id", job_id).eq("status", "new");
    return NextResponse.json({ ok: false, message: `${job.title}: no HR email. Saved it; tap to apply on the job site.`, url: safeUrl(job.url) ?? `/jobs/${job_id}` });
  }
  const { error } = await supabase.from("apply_requests").upsert({ job_id, source: "push", done_at: null, note: null });
  if (error) return NextResponse.json({ ok: false, message: error.message }, { status: 500 });
  await supabase.from("jobs").update({ status: "saved" }).eq("id", job_id).eq("status", "new");
  return NextResponse.json({ ok: true, message: `${job.title}${job.company ? " · " + job.company : ""}: tailored email + CV go out in the next scan (within an hour).`, url: `/jobs/${job_id}` });
}
