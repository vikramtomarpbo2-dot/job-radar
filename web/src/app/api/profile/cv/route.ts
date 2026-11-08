import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/supabase/server";
import { generateJson } from "@/lib/gemini";

export const maxDuration = 60;

type Parsed = {
  full_name?: string; headline?: string; email?: string; phone?: string; location?: string; linkedin?: string;
  summary?: string; skills?: string[]; experience_years?: number; cv_text?: string;
};

export async function POST(req: Request) {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { supabase } = auth;

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a PDF file." }, { status: 400 });
  if (file.type !== "application/pdf") return NextResponse.json({ error: "Upload your CV as a PDF." }, { status: 400 });
  if (file.size > 4 * 1024 * 1024) return NextResponse.json({ error: "The PDF must be under 4 MB." }, { status: 400 });

  const bytes = Buffer.from(await file.arrayBuffer());
  const path = `cv-${Date.now()}.pdf`;
  const { error: upErr } = await supabase.storage.from("cv").upload(path, bytes, { contentType: "application/pdf", upsert: true });
  if (upErr) return NextResponse.json({ error: `Upload failed: ${upErr.message}` }, { status: 500 });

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
    await supabase.from("profile").update({ cv_path: path, cv_file_name: file.name, updated_at: new Date().toISOString() }).eq("id", 1);
    return NextResponse.json({ error: `CV saved, but AI couldn't read it: ${e instanceof Error ? e.message : "unknown error"}` }, { status: 502 });
  }

  const { data: old } = await supabase.from("profile").select("cv_path").eq("id", 1).maybeSingle();
  const update = {
    full_name: parsed.full_name || null, headline: parsed.headline || null, email: parsed.email || null,
    phone: parsed.phone || null, location: parsed.location || null, linkedin: parsed.linkedin || null,
    summary: parsed.summary || null, skills: (parsed.skills ?? []).map(String).slice(0, 25),
    experience_years: typeof parsed.experience_years === "number" ? parsed.experience_years : null,
    cv_text: parsed.cv_text || null, cv_path: path, cv_file_name: file.name, updated_at: new Date().toISOString(),
  };
  const { data, error } = await supabase.from("profile").update(update).eq("id", 1).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (old?.cv_path && old.cv_path !== path) await supabase.storage.from("cv").remove([old.cv_path]);
  return NextResponse.json({ profile: data });
}
