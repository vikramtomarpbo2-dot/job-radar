"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Bell, Volume2, Vibrate, MonitorSmartphone, LoaderCircle, CircleCheck, Send } from "lucide-react";
import { Panel, PanelTitle, btn } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import { CATEGORIES, chime, savePrefs, type Category, type NotifyPrefs, type Priority } from "@/lib/notifications";
import { cn } from "@/lib/format";
import { PushToggle } from "./push-toggle";

/** Settings → Notifications: what makes noise, how, and a test button. Everything is still listed in the bell. */
export function NotifyPrefsPanel({ initial }: { initial: NotifyPrefs }) {
  const router = useRouter();
  const [p, setP] = useState(initial);
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [msg, setMsg] = useState("");
  const set = (patch: Partial<NotifyPrefs>) => setP((x) => ({ ...x, ...patch }));

  async function browser(on: boolean) {
    if (!on) return set({ browser: false });
    try {
      const perm = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      set({ browser: perm === "granted" });
      if (perm !== "granted") setMsg("Your browser blocked notifications. Allow them in the site settings, then try again.");
    } catch { setMsg("This browser doesn't support notifications."); }
  }
  async function save() {
    setState("busy"); setMsg("");
    const { error } = await savePrefs(p);
    if (error) { setMsg(error.message); setState("idle"); return; }
    setState("done"); setTimeout(() => setState("idle"), 2000);
    router.refresh();
  }
  async function test() {
    await createClient().from("notifications").insert({ category: "system", kind: "test", priority: "high",
      title: "Test notification", body: "If you heard a chime and see this in the bell, notifications work.", href: "/notifications" });
    if (p.sound) chime(true);
    setMsg("Test sent. Check the bell.");
  }

  return (
    <Panel className="scroll-mt-24 p-5 md:p-6">
      <div id="notifications" className="relative -top-24" />
      <PanelTitle aside={<Bell size={18} className="text-lagoon" />}>Notifications</PanelTitle>
      <p className="-mt-2 mb-4 text-sm text-muted">Everything always appears in the bell. These choose what pops up, chimes or buzzes.</p>
      <p className="mb-2 text-sm font-semibold">Alert me about</p>
      <div className="flex flex-wrap gap-2">
        {CATEGORIES.filter((c) => c.k !== "all").map((c) => {
          const k = c.k as Category;
          const on = p.categories[k] !== false;
          return (
            <button key={k} type="button" aria-pressed={on} onClick={() => set({ categories: { ...p.categories, [k]: !on } })}
              className={cn("rounded-full px-3.5 py-2 text-sm font-bold transition-colors", on ? "btn-grad" : "bg-[var(--glass)] text-muted")}>{c.l}</button>
          );
        })}
      </div>
      <p className="mb-2 mt-5 text-sm font-semibold">Only for</p>
      <div className="flex flex-wrap gap-2">
        {([["low", "Everything"], ["normal", "Normal and important"], ["high", "Important only"]] as [Priority, string][]).map(([v, l]) => (
          <button key={v} type="button" aria-pressed={p.min_priority === v} onClick={() => set({ min_priority: v })}
            className={cn("rounded-full px-3.5 py-2 text-sm font-semibold", p.min_priority === v ? "bg-[var(--btn2-bg)] text-[var(--btn2-fg)] ring-2 ring-[var(--lagoon)]" : "bg-[var(--glass)] text-muted")}>{l}</button>
        ))}
      </div>
      <div className="mt-5 grid gap-2 sm:grid-cols-3">
        <Toggle icon={<Volume2 size={16} />} label="Sound" on={p.sound} onChange={(v) => { set({ sound: v }); if (v) chime(); }} />
        <Toggle icon={<Vibrate size={16} />} label="Vibration" hint="Phones" on={p.vibrate} onChange={(v) => { set({ vibrate: v }); try { if (v) navigator.vibrate?.(60); } catch {} }} />
        <Toggle icon={<MonitorSmartphone size={16} />} label="Browser pop-ups" hint="While the app is open in a tab" on={p.browser} onChange={browser} />
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <button onClick={save} disabled={state === "busy"} className={cn(btn.base, btn.primary)}>
          {state === "busy" ? <LoaderCircle size={16} className="animate-spin" /> : state === "done" ? <CircleCheck size={16} /> : null} {state === "done" ? "Saved" : "Save preferences"}
        </button>
        <button onClick={test} className={cn(btn.base, btn.soft)}><Send size={15} /> Send a test</button>
        {msg && <span className="text-sm text-muted">{msg}</span>}
      </div>
      <PushToggle />
      <p className="mt-3 text-xs text-faint">Telegram and WhatsApp alerts have their own settings above.</p>
    </Panel>
  );
}

function Toggle({ icon, label, hint, on, onChange }: { icon: React.ReactNode; label: string; hint?: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)}
      className="flex items-center gap-3 rounded-[20px] bg-[var(--glass)] px-3.5 py-3 text-left">
      <span className="grid h-9 w-9 place-items-center rounded-full bg-[var(--surface)] text-lagoon">{icon}</span>
      <span className="min-w-0 flex-1"><span className="block text-sm font-bold">{label}</span>{hint && <span className="block text-xs text-muted">{hint}</span>}</span>
      <span className={cn("relative h-6 w-11 shrink-0 rounded-full transition-colors", on ? "bg-[var(--lagoon)]" : "bg-[var(--glass-strong)]")}>
        <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all", on ? "left-[22px]" : "left-0.5")} />
      </span>
    </button>
  );
}
