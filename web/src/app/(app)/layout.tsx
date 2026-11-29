import { Shell } from "@/components/shell";
import type { BellData } from "@/components/bell";
import { requireOwnerPage } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { supabase } = await requireOwnerPage();
  const [{ count }, { data: run }, { data: st }, { data: recent }, { data: prof }] = await Promise.all([
    supabase.from("jobs").select("id", { count: "exact", head: true }).eq("status", "new"),
    supabase.from("runs").select("started_at,errors").order("started_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("settings").select("bell_seen_at").eq("id", 1).maybeSingle(),
    supabase.from("jobs").select("id,title,company,location,country,ai_score,found_at").neq("status", "hidden")
      .order("found_at", { ascending: false }).limit(15),
    supabase.from("profile").select("full_name").eq("id", 1).maybeSingle(),
  ]);
  const seenAt = (st?.bell_seen_at as string | undefined) ?? new Date(0).toISOString();
  const { count: unseen } = await supabase.from("jobs").select("id", { count: "exact", head: true })
    .neq("status", "hidden").gt("found_at", seenAt);
  const bell: BellData = { seenAt, items: (recent ?? []) as BellData["items"], unseen: unseen ?? 0 };
  const lastScan = run ? { at: run.started_at as string, errors: ((run.errors as string[] | null) ?? []).length } : null;
  const initial = ((prof?.full_name as string | undefined) ?? "").trim().charAt(0).toUpperCase();
  return <Shell newCount={count ?? 0} lastScan={lastScan} bell={bell} initial={initial}>{children}</Shell>;
}
