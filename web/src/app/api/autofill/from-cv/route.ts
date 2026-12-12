import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/supabase/server";
import { generateJson } from "@/lib/gemini";

export const maxDuration = 60;

/** Reads your CV text and suggests the autofill details it contains (education, current job, city...). */
export async function POST() {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { data: p } = await auth.supabase.from("profile").select("full_name,location,cv_text,experience_years").eq("id", 1).maybeSingle();
  if (!p?.cv_text) return NextResponse.json({ error: "Upload your CV on this page first." }, { status: 400 });
  try {
    const out = await generateJson<Record<string, unknown>>([{ text: `From this CV, return JSON with only facts it states (use "" when not stated):
{"first_name": "", "last_name": "", "city": "", "state": "", "address": "", "pincode": "", "current_company": "", "current_title": "",
 "total_exp_years": <number or "">, "degree": "<e.g. B.Tech>", "branch": "<e.g. Mechanical Engineering>", "college": "",
 "grad_year": "", "cgpa": "<CGPA or percentage as written>", "class12_pct": "", "class10_pct": "", "languages": "<comma separated>",
 "github": "", "portfolio": ""}

CV:
${String(p.cv_text).slice(0, 8000)}` }], 0.1);
    return NextResponse.json({ autofill: out });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
