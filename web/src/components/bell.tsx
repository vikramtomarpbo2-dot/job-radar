"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell as BellIcon, BellRing, CheckCheck, MapPin } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { cn, flagOf, scoreTone, timeAgo } from "@/lib/format";

export type BellJob = { id: string; title: string; company: string; location: string; country: string; ai_score: number | null; found_at: string };
export type BellData = { seenAt: string; items: BellJob[]; unseen: number };

const POLL_MS = 90_000;
const COLS = "id,title,company,location,country,ai_score,found_at";
const ALERT_KEY = "jf-desktop-alerts";
const alertsOn = () => {
  try { return localStorage.getItem(ALERT_KEY) === "1" && "Notification" in window && Notification.permission === "granted"; } catch { return false; }
};

/** Bell in the top bar: badge with jobs found since you last looked, dropdown with the latest finds.
 *  Polls every 90 s while the tab is open and can raise a desktop notification for new arrivals. */
export function Bell({ initial }: { initial: BellData }) {
  const [items, setItems] = useState(initial.items);
  const [unseen, setUnseen] = useState(initial.unseen);
  const [seenAt, setSeenAt] = useState(initial.seenAt);
  const [highlightAfter, setHighlightAfter] = useState(initial.seenAt); // keeps "new" dots while the panel is open
  const [open, setOpen] = useState(false);
  const [alerts, setAlerts] = useState(() => typeof window !== "undefined" && alertsOn()); // only rendered once the panel opens
  const newest = useRef(initial.items[0]?.found_at ?? initial.seenAt);
  const box = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    const sb = createClient();
    const [{ data }, { count }] = await Promise.all([
      sb.from("jobs").select(COLS).neq("status", "hidden").order("found_at", { ascending: false }).limit(15),
      sb.from("jobs").select("id", { count: "exact", head: true }).neq("status", "hidden").gt("found_at", seenAt),
    ]);
    if (!data) return;
    const fresh = (data as BellJob[]).filter((j) => j.found_at > newest.current);
    if (fresh.length) {
      newest.current = data[0].found_at;
      try {
        if (alertsOn() && document.hidden) {
          const n = new Notification(`${fresh.length} new job${fresh.length === 1 ? "" : "s"} on Vikram’s Job Search`, {
            body: fresh.slice(0, 3).map((j) => `${j.title}${j.company ? ` · ${j.company}` : ""}`).join("\n"), icon: "/icon.svg", tag: "jf-new",
          });
          n.onclick = () => { window.focus(); n.close(); };
        }
      } catch {}
    }
    setItems(data as BellJob[]);
    setUnseen(count ?? 0);
  }, [seenAt]);

  useEffect(() => {
    const id = setInterval(() => { if (!document.hidden || alertsOn()) refresh(); }, POLL_MS);
    const onVis = () => { if (!document.hidden) refresh(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", onVis); };
  }, [refresh]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  async function markSeen() {
    const now = new Date().toISOString();
    setUnseen(0); setSeenAt(now);
    await createClient().from("settings").update({ bell_seen_at: now }).eq("id", 1);
  }
  function toggle() {
    const next = !open;
    setOpen(next);
    if (next) { setHighlightAfter(seenAt); if (unseen > 0) markSeen(); }
  }
  async function toggleAlerts() {
    try {
      if (alerts) { localStorage.setItem(ALERT_KEY, "0"); setAlerts(false); return; }
      const p = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      const on = p === "granted";
      localStorage.setItem(ALERT_KEY, on ? "1" : "0");
      setAlerts(on);
    } catch { setAlerts(false); }
  }

  const Icon = unseen > 0 ? BellRing : BellIcon;
  const freshCount = items.filter((j) => j.found_at > highlightAfter).length;
  return (
    <div ref={box} className="relative">
      <button onClick={toggle} aria-label={unseen ? `${unseen} new jobs` : "Notifications"} aria-expanded={open} aria-haspopup="dialog"
        className={cn("relative inline-flex h-11 w-11 items-center justify-center rounded-full text-ink transition-[background-color,transform] duration-150 active:scale-95",
          open ? "bg-[var(--glass-strong)]" : "bg-[var(--glass)] hover:bg-[var(--glass-strong)]")}>
        <Icon size={18} className={unseen > 0 ? "bell-ring" : undefined} />
        {unseen > 0 && (
          <span className="absolute -right-0.5 -top-0.5 min-w-[19px] rounded-full bg-[var(--c-yellow)] px-1 text-center text-[10px] font-bold leading-[19px] tabular text-[var(--c-ink)] ring-2 ring-[var(--bg)]">
            {unseen > 99 ? "99+" : unseen}
          </span>
        )}
      </button>

      {open && (
        <div role="dialog" aria-label="New jobs"
          className="glass-strong pop-in fixed inset-x-3 top-[72px] z-50 overflow-hidden rounded-[24px] sm:absolute sm:inset-x-auto sm:right-0 sm:top-12 sm:w-[390px]">
          <div className="flex items-center justify-between gap-3 border-b border-[var(--stroke)] px-4 py-3">
            <p className="font-display text-[19px] leading-none">New jobs</p>
            {freshCount > 0
              ? <span className="text-xs text-muted">{freshCount}{freshCount === 15 ? "+" : ""} since you last looked</span>
              : <span className="flex items-center gap-1.5 text-xs text-muted"><CheckCheck size={14} className="text-good" /> All caught up</span>}
          </div>
          <ul className="max-h-[min(60vh,440px)] overflow-y-auto scroll-thin p-2">
            {items.map((j) => {
              const fresh = j.found_at > highlightAfter;
              return (
                <li key={j.id}>
                  <Link href={`/jobs/${j.id}`} onClick={() => setOpen(false)}
                    className={cn("flex items-center gap-3 rounded-2xl px-2.5 py-2.5 transition-colors hover:bg-[var(--glass-hover)]", fresh && "bg-[var(--glass)]")}>
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-[13px] font-semibold tabular"
                      style={{ color: scoreTone(j.ai_score), background: `color-mix(in srgb, ${scoreTone(j.ai_score)} 14%, transparent)` }}>{j.ai_score ?? "–"}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{j.title}</span>
                      <span className="flex items-center gap-1 truncate text-xs text-muted">
                        {j.company && <span className="truncate">{j.company}</span>}
                        {j.location && <><MapPin size={11} className="shrink-0" /><span className="truncate">{flagOf(j.country)} {j.location.split(",")[0]}</span></>}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-[11px] text-faint" suppressHydrationWarning>{timeAgo(j.found_at)}</span>
                      {fresh && <span className="h-2 w-2 rounded-full bg-[var(--c-yellow)]" aria-label="New" />}
                    </span>
                  </Link>
                </li>
              );
            })}
            {!items.length && <li className="px-3 py-8 text-center text-sm text-muted">No jobs yet. New finds show up here after each scan.</li>}
          </ul>
          <div className="flex items-center justify-between gap-3 border-t border-[var(--stroke)] px-4 py-3 text-sm">
            <Link href="/jobs?status=new&sort=new" onClick={() => setOpen(false)} className="font-semibold text-lagoon hover:underline">See all new jobs →</Link>
            <button onClick={toggleAlerts} className="flex items-center gap-2 text-muted hover:text-ink" role="switch" aria-checked={alerts}>
              Desktop alerts
              <span className={cn("relative h-5 w-9 rounded-full transition-colors", alerts ? "bg-[var(--lagoon)]" : "bg-[var(--glass-strong)]")}>
                <span className={cn("absolute top-0.5 h-4 w-4 rounded-full transition-all duration-200", alerts ? "left-[18px] bg-[var(--c-ink)]" : "left-0.5 bg-[var(--muted)]")} />
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
