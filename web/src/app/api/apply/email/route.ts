import { NextResponse } from "next/server";
import nodemailer from "nodemailer";
import { requireOwnerApi } from "@/lib/db/server";
import { getFile } from "@/lib/storage";
import { isUuid, oneEmail, oneLine, pdfName } from "@/lib/safe";

export const maxDuration = 30;

export async function POST(req: Request) {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { supabase } = auth;

  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, "");
  if (!user || !pass) return NextResponse.json({ error: "Gmail isn't connected yet. See Settings." }, { status: 400 });

  const sent = (await req.json().catch(() => null)) ?? {};
  const jobId = sent.jobId, to = oneEmail(sent.to), subject = oneLine(sent.subject, 300), body = String(sent.body ?? "").trim();
  if (!isUuid(jobId)) return NextResponse.json({ error: "Open the job again and retry." }, { status: 400 });
  if (!to) return NextResponse.json({ error: "Enter one valid recruiter email." }, { status: 400 });
  if (!subject || !body) return NextResponse.json({ error: "The email needs a subject and a message." }, { status: 400 });
  if (body.length > 20_000) return NextResponse.json({ error: "The message is too long." }, { status: 400 });
  // check the job first, so nothing is sent that can't be recorded afterwards
  const { data: job } = await supabase.from("jobs").select("notes").eq("id", jobId).maybeSingle();
  if (!job) return NextResponse.json({ error: "Job not found." }, { status: 404 });

  const { data: profile } = await supabase.from("profile").select("full_name,cv_path,cv_file_name").eq("id", 1).maybeSingle();
  const attachments: { filename: string; content: Buffer; contentType: string }[] = [];
  if (profile?.cv_path) {
    const file = await getFile(profile.cv_path as string);
    if (file) attachments.push({
      filename: pdfName(profile.cv_file_name),
      content: file,
      contentType: "application/pdf",
    });
  }

  try {
    const transport = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass } });
    await transport.sendMail({
      from: profile?.full_name ? { name: oneLine(profile.full_name, 100), address: user } : user,
      to, subject, text: body, attachments,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "unknown error";
    return NextResponse.json({ error: msg.includes("535") ? "Gmail rejected the app password. Create a new one." : `Sending failed: ${msg}` }, { status: 502 });
  }

  const { data: prev } = await supabase.from("outbox").select("mode").eq("job_id", jobId).maybeSingle();
  await supabase.from("outbox").upsert({
    job_id: jobId, to_email: to, subject, body, state: "sent",
    mode: prev?.mode ?? "manual", sent_at: new Date().toISOString(), error: null,
  });
  const stamp = new Date().toLocaleString("en-GB", { timeZone: "Asia/Muscat", dateStyle: "medium", timeStyle: "short" });
  await supabase.from("jobs").update({
    status: "applied",
    notes: `${job.notes ? job.notes + "\n" : ""}${stamp}: emailed ${to} ("${subject}")${attachments.length ? " with CV" : ""}`,
  }).eq("id", jobId);
  return NextResponse.json({ ok: true });
}
