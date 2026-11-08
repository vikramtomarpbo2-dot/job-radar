import { createClient } from "@/lib/supabase/server";
import type { Profile } from "@/lib/types";
import { aiConfigured } from "@/lib/gemini";
import { ProfileForm } from "./profile-form";
import { Autofill } from "./autofill";

export const metadata = { title: "Profile" };

export default async function ProfilePage() {
  const supabase = await createClient();
  const [{ data }, { count }] = await Promise.all([
    supabase.from("profile").select("*").eq("id", 1).single(),
    supabase.from("jobs").select("id", { count: "exact", head: true }).is("ai_score", null).neq("status", "hidden"),
  ]);
  return (
    <div className="space-y-5">
      <header className="px-1 pt-2">
        <h1 className="reveal hero-text font-display text-[3.2rem] leading-none md:text-[4rem]">Profile</h1>
        <p className="mt-1 max-w-2xl text-muted">The AI scores every job and writes every apply kit from this. Upload your CV and it fills in automatically.</p>
      </header>
      <ProfileForm initial={data as Profile} unscored={count ?? 0} aiReady={aiConfigured()} />
      <Autofill profile={data as Profile} />
    </div>
  );
}
