import { createClient } from "@/lib/supabase/server";
import type { Settings, Watch } from "@/lib/types";
import { aiConfigured } from "@/lib/gemini";
import { SettingsForm } from "./settings-form";
import { PasswordForm } from "./password-form";
import { Watchlist } from "./watchlist";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const supabase = await createClient();
  const [{ data }, { data: watch }] = await Promise.all([
    supabase.from("settings").select("config,apply_mode,min_alert_score,mail_ok,mail_checked_at,mail_error").eq("id", 1).single(),
    supabase.from("watchlist").select("*").order("created_at", { ascending: false }),
  ]);
  const status = {
    ai: aiConfigured(),
    mail: Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD),
  };
  return (
    <div className="space-y-5">
      <header className="px-1 pt-2">
        <h1 className="reveal hero-text font-display text-[3.2rem] leading-none md:text-[4rem]">Settings</h1>
        <p className="mt-1 text-muted">What to search for, how to apply and when to alert you. Changes apply from the next scan.</p>
      </header>
      <SettingsForm initial={data as Settings} status={status} />
      <Watchlist initial={(watch ?? []) as Watch[]} />
      <div className="max-w-xl"><PasswordForm /></div>
    </div>
  );
}
