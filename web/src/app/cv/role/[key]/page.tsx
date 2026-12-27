import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requireOwnerPage } from "@/lib/db/server";
import { CvPaper } from "@/components/cv-paper";
import type { CvVersion } from "@/lib/types";
import { PrintBar } from "../../print-bar";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "CV version" };

export default async function RoleCvPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  if (!/^[a-z]{3,20}$/.test(key)) notFound();
  const { supabase } = await requireOwnerPage();
  const { data } = await supabase.from("cv_versions").select("*").eq("role", key).maybeSingle();
  const version = data as CvVersion | null;
  if (!version) notFound();
  return (
    <div className="cv-wrap">
      <PrintBar fileName={`${version.cv.name || "CV"} - ${version.name}`} back="/profile#cv-versions" backLabel="Back to profile" label={`Your CV for ${version.name} roles`} />
      <CvPaper cv={version.cv} />
    </div>
  );
}
