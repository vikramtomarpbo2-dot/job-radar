import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requireOwnerPage } from "@/lib/db/server";
import { CvPaper } from "@/components/cv-paper";
import type { TailoredCv } from "@/lib/types";
import { PrintBar } from "../print-bar";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tailored CV" };

export default async function CvPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase } = await requireOwnerPage();
  const [{ data: kit }, { data: job }] = await Promise.all([
    supabase.from("apply_kits").select("tailored_cv").eq("job_id", id).maybeSingle(),
    supabase.from("jobs").select("title,company").eq("id", id).maybeSingle(),
  ]);
  const cv = kit?.tailored_cv as TailoredCv | null;
  if (!cv || !job) notFound();
  return (
    <div className="cv-wrap">
      <PrintBar fileName={`${cv.name || "CV"} - ${job.company || job.title}`} back={`/jobs/${id}?tab=cv`} backLabel="Back to job"
        label={`Tailored for ${job.title}${job.company ? ` · ${job.company}` : ""}`} />
      <CvPaper cv={cv} />
    </div>
  );
}
