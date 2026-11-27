import { createClient } from "@/lib/supabase/server";
import type { Settings, Watch } from "@/lib/types";
import { aiConfigured } from "@/lib/gemini";
import { PageHeader } from "@/components/ui";
import { SettingsForm } from "./settings-form";
import { PasswordForm } from "./password-form";
import { Watchlist } from "./watchlist";
import { AutoApply, type Finder, type Waiting } from "./auto-apply";
import { eligibleJobs, usedToday, type ApplyCfg } from "@/lib/autoapply";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const supabase = await createClient();
  const [{ data }, { data: watch }] = await Promise.all([
    supabase.from("settings").select("config,apply_mode,min_alert_score,mail_ok,mail_checked_at,mail_error").eq("id", 1).single(),
    supabase.from("watchlist").select("*").order("created_at", { ascending: false }),
  ]);
  const cfg = ((data?.config as { apply?: ApplyCfg } | null)?.apply ?? {}) as ApplyCfg;
  const [eligible, used, { data: waitRows }, { data: contacts }] = await Promise.all([
    eligibleJobs(supabase, cfg),
    usedToday(supabase),
    supabase.from("outbox").select("job_id,to_email,state,jobs(title,company)").in("state", ["draft", "approved"])
      .order("created_at", { ascending: false }).limit(20),
    supabase.from("contacts").select("company,email,position,checked_at").order("checked_at", { ascending: false }).limit(500),
  ]);
  const waiting: Waiting[] = (waitRows ?? []).map((w) => {
    const j = (Array.isArray(w.jobs) ? w.jobs[0] : w.jobs) as { title: string; company: string } | null;
    return { job_id: w.job_id, to_email: w.to_email, state: w.state, title: j?.title ?? "Job", company: j?.company ?? "" };
  });
  const withEmail = (contacts ?? []).filter((c) => c.email);
  const finder: Finder = { found: withEmail.length, checked: (contacts ?? []).length,
    recent: withEmail.slice(0, 5).map((c) => ({ company: c.company, email: c.email as string, position: c.position })) };
  const status = {
    ai: aiConfigured(),
    mail: Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD),
  };
  return (
    <div className="space-y-5">
      <PageHeader emoji="⚙️" tone="yellow" title="Settings"
        sub="What to search for, how to apply and when to alert you. Changes apply from the next scan." />
      <SettingsForm initial={data as Settings} status={status} />
      <AutoApply mode={(data as Settings).apply_mode} eligible={eligible.length} used={used} cap={cfg.daily_cap ?? 5}
        minScore={cfg.min_score ?? 80} waiting={waiting} finder={finder} aiReady={status.ai} />
      <Watchlist initial={(watch ?? []) as Watch[]} />
      <div className="max-w-xl"><PasswordForm /></div>
    </div>
  );
}
