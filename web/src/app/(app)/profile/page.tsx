import { UserRound } from "lucide-react";
import { createClient } from "@/lib/db/server";
import type { CvVersion, Profile } from "@/lib/types";
import { aiConfigured } from "@/lib/gemini";
import { PageHeader } from "@/components/ui";
import { ProfileForm } from "./profile-form";
import { Autofill } from "./autofill";
import { CvVersions } from "./cv-versions";

export const metadata = { title: "Profile" };

export default async function ProfilePage() {
  const supabase = await createClient();
  const [{ data }, { count }, { data: versions }] = await Promise.all([
    supabase.from("profile").select("*").eq("id", 1).single(),
    supabase.from("jobs").select("id", { count: "exact", head: true }).is("ai_score", null).neq("status", "hidden"),
    supabase.from("cv_versions").select("*").order("name"),
  ]);
  return (
    <div className="space-y-5">
      <PageHeader icon={<UserRound size={22} />} title="Profile"
        sub="The AI scores every job and writes every apply kit from this. Upload your CV and it fills in automatically." />
      <ProfileForm initial={data as Profile} unscored={count ?? 0} aiReady={aiConfigured()} />
      <CvVersions versions={(versions ?? []) as CvVersion[]} hasCv={Boolean((data as Profile | null)?.cv_text)} />
      <Autofill profile={data as Profile} />
    </div>
  );
}
