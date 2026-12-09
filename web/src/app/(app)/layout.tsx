import { Shell } from "@/components/shell";
import type { BellData } from "@/components/bell";
import { requireOwnerPage } from "@/lib/supabase/server";
import { NOTE_COLS, prefsOf, type Note } from "@/lib/notifications";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { supabase } = await requireOwnerPage();
  const [{ count }, { data: run }, { data: st }, { data: notes }, { count: unread }, { data: prof }] = await Promise.all([
    supabase.from("jobs").select("id", { count: "exact", head: true }).eq("status", "new"),
    supabase.from("runs").select("started_at,errors").order("started_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("settings").select("notify_prefs").eq("id", 1).maybeSingle(),
    supabase.from("notifications").select(NOTE_COLS).order("created_at", { ascending: false }).limit(40),
    supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null),
    supabase.from("profile").select("full_name").eq("id", 1).maybeSingle(),
  ]);
  const bell: BellData = { items: (notes ?? []) as Note[], unread: unread ?? 0, prefs: prefsOf(st?.notify_prefs) };
  const lastScan = run ? { at: run.started_at as string, errors: ((run.errors as string[] | null) ?? []).length } : null;
  const initial = ((prof?.full_name as string | undefined) ?? "").trim().charAt(0).toUpperCase();
  return <Shell newCount={count ?? 0} lastScan={lastScan} bell={bell} initial={initial}>{children}</Shell>;
}
