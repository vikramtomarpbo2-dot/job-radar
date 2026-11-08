import { NextResponse } from "next/server";
import nodemailer from "nodemailer";
import { requireOwnerApi } from "@/lib/supabase/server";

export const maxDuration = 30;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: Request) {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { supabase } = auth;

  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, "");
  if (!user || !pass) return NextResponse.json({ error: "Gmail isn't connected yet. See Settings." }, { status: 400 });

  const { jobId, to, subject, body } = await req.json().catch(() => ({}));
  if (!jobId || !EMAIL_RE.test(String(to ?? ""))) return NextResponse.json({ error: "Enter a valid recruiter email." }, { status: 400 });
  if (!subject || !body) return NextResponse.json({ error: "The email needs a subject and a message." }, { status: 400 });

  const { data: profile } = await supabase.from("profile").select("full_name,cv_path,cv_file_name").eq("id", 1).maybeSingle();
  const attachments: { filename: string; content: Buffer; contentType: string }[] = [];
  if (profile?.cv_path) {
    const { data: file } = await supabase.storage.from("cv").download(profile.cv_path);
    if (file) attachments.push({
      filename: profile.cv_file_name || "CV.pdf",
      content: Buffer.from(await file.arrayBuffer()),
      contentType: "application/pdf",
    });
  }

  try {
    const transport = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass } });
    await transport.sendMail({
      from: profile?.full_name ? `"${profile.full_name}" <${user}>` : user,
      to: String(to), subject: String(subject), text: String(body), attachments,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "unknown error";
    return NextResponse.json({ error: msg.includes("535") ? "Gmail rejected the app password. Create a new one." : `Sending failed: ${msg}` }, { status: 502 });
  }

  const { data: prev } = await supabase.from("outbox").select("mode").eq("job_id", jobId).maybeSingle();
  await supabase.from("outbox").upsert({
    job_id: jobId, to_email: String(to), subject: String(subject), body: String(body), state: "sent",
    mode: prev?.mode ?? "manual", sent_at: new Date().toISOString(), error: null,
  });
  const { data: job } = await supabase.from("jobs").select("notes").eq("id", jobId).maybeSingle();
  const stamp = new Date().toLocaleString("en-GB", { timeZone: "Asia/Muscat", dateStyle: "medium", timeStyle: "short" });
  await supabase.from("jobs").update({
    status: "applied",
    notes: `${job?.notes ? job.notes + "\n" : ""}${stamp}: emailed ${to} ("${subject}")${attachments.length ? " with CV" : ""}`,
  }).eq("id", jobId);
  return NextResponse.json({ ok: true });
}
