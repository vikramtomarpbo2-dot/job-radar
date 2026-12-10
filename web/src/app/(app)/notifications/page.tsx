import { Bell } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui";
import { NOTE_COLS, type Note } from "@/lib/notifications";
import { History } from "./history";

export const metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const supabase = await createClient();
  const { data } = await supabase.from("notifications").select(NOTE_COLS).order("created_at", { ascending: false }).limit(300);
  return (
    <div className="space-y-5">
      <PageHeader icon={<Bell size={22} />} title="Notifications" sub="Every alert from your scans, applications and Sky, newest first." />
      <History initial={(data ?? []) as Note[]} />
    </div>
  );
}
