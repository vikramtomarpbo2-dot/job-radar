import { Shell } from "@/components/shell";
import { requireOwnerPage } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { supabase } = await requireOwnerPage();
  const { count } = await supabase.from("jobs").select("id", { count: "exact", head: true }).eq("status", "new");
  return <Shell newCount={count ?? 0}>{children}</Shell>;
}
