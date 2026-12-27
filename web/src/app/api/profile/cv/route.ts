import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/db/server";
import { generateJson } from "@/lib/gemini";
import { deleteFile, putFile } from "@/lib/storage";
import { isPdf, pdfName } from "@/lib/safe";

export const maxDuration = 120;

type Parsed = {
  full_name?: string; headline?: string; email?: string; phone?: string; location?: string; linkedin?: string;
  summary?: string; skills?: string[]; experience_years?: number; cv_text?: string;
};

export async function POST(req: Request) {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { supabase } = auth;

  if (Number(req.headers.get("content-length") ?? 0) > 5 * 1024 * 1024) return NextResponse.json({ error: "The PDF must be under 4 MB." }, { status: 413 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a PDF file." }, { status: 400 });
  if (file.type !== "application/pdf") return NextResponse.json({ error: "Upload your CV as a PDF." }, { status: 400 });
  if (file.size > 4 * 1024 * 1024) return NextResponse.json({ error: "The PDF must be under 4 MB." }, { status: 400 });

  const bytes = Buffer.from(await file.arrayBuffer());
  if (!isPdf(bytes)) return NextResponse.json({ error: "That file isn’t a real PDF. Save your CV as a PDF and upload it again." }, { status: 400 });
  const name = pdfName(file.name);
  const path = `cv-${Date.now()}.pdf`;
  try {
    await putFile(path, bytes, "application/pdf");
  } catch (e) {
    return NextResponse.json({ error: `Upload failed: ${e instanceof Error ? e.message : "storage error"}` }, { status: 500 });
  }

  // Link the file to the profile straight away, so it's attached to applications even if AI reading fails.
  const { data: old } = await supabase.from("profile").select("cv_path").eq("id", 1).maybeSingle();
  const { error: linkErr } = await supabase.from("profile")
    .update({ cv_path: path, cv_file_name: name, updated_at: new Date().toISOString() }).eq("id", 1);
  if (linkErr) return NextResponse.json({ error: `Couldn't save the CV to your profile: ${linkErr.message}` }, { status: 500 });
  if (old?.cv_path && old.cv_path !== path) await deleteFile(old.cv_path as string);

  let parsed: Parsed = {};
  try {
    parsed = await generateJson<Parsed>([
      { inline_data: { mime_type: "application/pdf", data: bytes.toString("base64") } },
      { text: `Read this CV and return JSON with exactly what it says, inventing nothing:
{"full_name": "", "headline": "<one-line professional headline>", "email": "", "phone": "", "location": "",
 "linkedin": "<url or empty>", "summary": "<3-4 sentence professional summary in third person>",
 "skills": [<up to 20 concrete skills, tools and methods>], "experience_years": <total professional years as a number>,
 "cv_text": "<the full CV as clean plain text>"}` },
    ], 0.1);
  } catch (e) {
    const { data: saved } = await supabase.from("profile").select("*").eq("id", 1).single();
    return NextResponse.json({ profile: saved, error: `CV saved, but AI couldn't read it: ${e instanceof Error ? e.message : "unknown error"}` }, { status: 502 });
  }

  // Only fill in what the CV actually contains; keep anything you've already typed for the rest.
  const update: Record<string, unknown> = { cv_path: path, cv_file_name: name, updated_at: new Date().toISOString() };
  for (const k of ["full_name", "headline", "email", "phone", "location", "linkedin", "summary", "cv_text"] as const) {
    if (typeof parsed[k] === "string" && parsed[k]!.trim()) update[k] = parsed[k]!.trim();
  }
  const skills = (parsed.skills ?? []).map(String).filter(Boolean).slice(0, 25);
  if (skills.length) update.skills = skills;
  if (typeof parsed.experience_years === "number") update.experience_years = parsed.experience_years;
  const { data, error } = await supabase.from("profile").update(update).eq("id", 1).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ profile: data });
}
