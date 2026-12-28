import { SlidersHorizontal, Gauge, UserRound } from "lucide-react";
import { createClient, currentUser } from "@/lib/db/server";
import type { Settings, Watch } from "@/lib/types";
import { aiConfigured } from "@/lib/gemini";
import Link from "next/link";
import { PageHeader, Panel, PanelTitle, btn } from "@/components/ui";
import { BackgroundChoices } from "@/components/background-picker";
import { cn } from "@/lib/format";
import { SettingsForm } from "./settings-form";
import { SignInPanel } from "./sign-in";
import { Watchlist } from "./watchlist";
import { AutoApply, type Finder, type Waiting } from "./auto-apply";
import { NotifyPrefsPanel } from "./notify-prefs";
import { ScanTrigger } from "./scan-trigger";
import { prefsOf } from "@/lib/notifications";
import { byFields, eligibleJobs, usedToday, type ApplyCfg } from "@/lib/autoapply";

export const metadata = { title: "Settings" };
const SECTIONS = [["background", "Background"], ["roles", "Roles"], ["where", "Where"], ["sources", "Sources"], ["sending", "Applications"], ["replies", "Replies"], ["hourly", "Scans"],
  ["auto-apply", "Queue"], ["notifications", "Alerts"], ["watchlist", "Watchlist"], ["connections", "Connections"]] as const;

export default async function SettingsPage() {
  const supabase = await createClient();
  const [{ data }, { data: watch }] = await Promise.all([
    supabase.from("settings").select("config,apply_mode,min_alert_score,mail_ok,mail_checked_at,mail_error,mail_paused_until,notify_prefs").eq("id", 1).single(),
    supabase.from("watchlist").select("*").order("created_at", { ascending: false }),
  ]);
  const cfg = ((data?.config as { apply?: ApplyCfg } | null)?.apply ?? {}) as ApplyCfg;
  const [eligible, used, { data: waitRows }, { data: withEmail, count: found }, { count: checked }, { data: prof }, { data: topCo }] = await Promise.all([
    eligibleJobs(supabase, cfg),
    usedToday(supabase),
    supabase.from("outbox").select("job_id,to_email,state,jobs(title,company)").in("state", ["draft", "approved"])
      .order("created_at", { ascending: false }).limit(20),
    supabase.from("contacts").select("company,email,position", { count: "exact" }).not("email", "is", null).neq("email", "").order("checked_at", { ascending: false }).limit(5),
    supabase.from("contacts").select("company_key", { count: "exact", head: true }),
    supabase.from("profile").select("skills").eq("id", 1).maybeSingle(),
    supabase.from("jobs").select("company").gte("ai_score", 70).neq("company", "").limit(500),
  ]);
  const coCount = new Map<string, number>();
  for (const r of topCo ?? []) coCount.set(r.company, (coCount.get(r.company) ?? 0) + 1);
  const suggest = { skills: ((prof?.skills as string[] | null) ?? []).slice(0, 12),
    companies: [...coCount.entries()].sort((x, y) => y[1] - x[1]).slice(0, 12).map(([c]) => c) };
  const waiting: Waiting[] = (waitRows ?? []).map((w) => {
    const j = (Array.isArray(w.jobs) ? w.jobs[0] : w.jobs) as { title: string; company: string } | null;
    return { job_id: w.job_id, to_email: w.to_email, state: w.state, title: j?.title ?? "Job", company: j?.company ?? "" };
  });
  const finder: Finder = { found: found ?? 0, checked: checked ?? 0,
    recent: (withEmail ?? []).map((c) => ({ company: c.company, email: c.email as string, position: c.position })) };
  const status = {
    ai: aiConfigured(),
    mail: Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD),
  };
  return (
    <div className="space-y-5">
      <PageHeader icon={<SlidersHorizontal size={22} />} title="Settings"
        sub="What to search for, where, how to apply and when to alert you. Changes apply from the next scan."
        aside={<div className="flex gap-2">
          <Link href="/usage" className={cn(btn.base, btn.soft, "py-2 text-sm")}><Gauge size={15} /> Usage & limits</Link>
          <Link href="/profile" className={cn(btn.base, btn.soft, "py-2 text-sm lg:hidden")}><UserRound size={15} /> Profile</Link>
        </div>} />
      <nav aria-label="Sections" className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
        {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`} className="shrink-0 rounded-full border border-[var(--stroke)] bg-[var(--glass)] px-3.5 py-2 text-[13px] font-medium text-muted transition-colors hover:text-ink">{label}</a>)}
      </nav>
      <Panel id="background" className="p-5 md:p-6">
        <PanelTitle aside={<span className="text-xs text-faint">Kept on this device</span>}>Background</PanelTitle>
        <BackgroundChoices className="max-w-xl" />
      </Panel>
      <SettingsForm initial={data as Settings} status={status} suggest={suggest} />
      <ScanTrigger />
      <AutoApply mode={(data as Settings).apply_mode} eligible={eligible.length} used={used} cap={cfg.daily_cap ?? 5}
        minScore={cfg.min_score ?? 80}
        rule={byFields(cfg) ? `your fields first, then entry-level jobs open to any graduate, ₹${Math.round((cfg.min_monthly_inr ?? 35000) / 1000)}k+/month${cfg.include_unlisted_salary ?? true ? " (or not saying)" : ""}, scams skipped` : undefined} waiting={waiting} finder={finder} aiReady={status.ai} />
      <NotifyPrefsPanel initial={prefsOf((data as { notify_prefs?: unknown } | null)?.notify_prefs)} />
      <Watchlist initial={(watch ?? []) as Watch[]} />
      <div className="max-w-xl"><SignInPanel email={(await currentUser())?.email ?? null} /></div>
    </div>
  );
}
