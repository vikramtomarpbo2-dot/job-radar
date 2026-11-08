import { Shell } from "@/components/shell";
import { requireOwnerPage } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { supabase } = await requireOwnerPage();
  const [{ count }, { data: run }] = await Promise.all([
    supabase.from("jobs").select("id", { count: "exact", head: true }).eq("status", "new"),
    supabase.from("runs").select("started_at,errors").order("started_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const lastScan = run ? { at: run.started_at as string, errors: ((run.errors as string[] | null) ?? []).length } : null;
  return <Shell newCount={count ?? 0} lastScan={lastScan}>{children}</Shell>;
}
