"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell as BellIcon, BellRing, CheckCheck, Settings2 } from "lucide-react";
import { createClient } from "@/lib/db/client";
import { CATEGORIES, NOTE_COLS, alerts, chime, markAllRead, markRead, removeNotes, type Category, type Note, type NotifyPrefs } from "@/lib/notifications";
import { NoteList } from "./note-list";
import { cn } from "@/lib/format";

export type BellData = { items: Note[]; unread: number; prefs: NotifyPrefs };
const POLL_MS = 60_000;

/** Notification centre: unread badge, categories, mark read / all read, delete, live updates with sound,
 *  vibration and browser notifications according to the preferences in Settings. */
export function Bell({ initial }: { initial: BellData }) {
  const router = useRouter();
  const [items, setItems] = useState<Note[]>(initial.items);
  const [unread, setUnread] = useState(initial.unread);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Category | "all">("all");
  const [ring, setRing] = useState(false);
  const prefs = useRef(initial.prefs);
  const box = useRef<HTMLDivElement>(null);
  const seen = useRef(new Set(initial.items.map((n) => n.id)));
  useEffect(() => { prefs.current = initial.prefs; }, [initial.prefs]);

  const announce = useCallback((n: Note) => {
    const p = prefs.current;
    if (!alerts(n, p)) return;
    setRing(true); setTimeout(() => setRing(false), 4000);
    if (p.sound) chime(n.priority === "high");
    if (p.vibrate) { try { navigator.vibrate?.(n.priority === "high" ? [60, 40, 60] : 50); } catch {} }
    if (p.browser && document.hidden) {
      try {
        if ("Notification" in window && Notification.permission === "granted") {
          const b = new Notification(n.title, { body: n.body ?? "", icon: "/icon-192.png?v=2", tag: n.id });
          b.onclick = () => { window.focus(); if (n.href) router.push(n.href); b.close(); };
        }
      } catch {}
    }
  }, [router]);

  const refresh = useCallback(async () => {
    const sb = createClient();
    const [{ data }, { count }] = await Promise.all([
      sb.from("notifications").select(NOTE_COLS).order("created_at", { ascending: false }).limit(40),
      sb.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null),
    ]);
    if (!data) return;
    for (const n of data as Note[]) if (!seen.current.has(n.id)) { seen.current.add(n.id); if (!n.read_at) announce(n); }
    setItems(data as Note[]);
    setUnread(count ?? 0);
  }, [announce]);

  // polling (the AWS backend has no live channel): every POLL_MS while the tab is visible, and on return to it
  useEffect(() => {
    const id = setInterval(() => { if (!document.hidden) refresh(); }, POLL_MS);
    const onVis = () => { if (!document.hidden) refresh(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", onVis); };
  }, [refresh]);

  // the Sky orb floats above this panel's footer on phones: hide it while the panel is open (companion.tsx)
  useEffect(() => {
    document.documentElement.toggleAttribute("data-panel", open);
    return () => { document.documentElement.removeAttribute("data-panel"); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const shown = tab === "all" ? items : items.filter((n) => n.category === tab);
  const unreadIn = (c: Category | "all") => items.filter((n) => !n.read_at && (c === "all" || n.category === c)).length;

  async function toggleRead(n: Note) {
    const read = !n.read_at;
    setItems((xs) => xs.map((x) => (x.id === n.id ? { ...x, read_at: read ? new Date().toISOString() : null } : x)));
    setUnread((u) => Math.max(0, u + (read ? -1 : 1)));
    await markRead([n.id], read);
  }
  async function del(n: Note) {
    setItems((xs) => xs.filter((x) => x.id !== n.id));
    if (!n.read_at) setUnread((u) => Math.max(0, u - 1));
    await removeNotes([n.id]);
  }
  async function openNote(n: Note) {
    setOpen(false);
    if (!n.read_at) { setItems((xs) => xs.map((x) => (x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x))); setUnread((u) => Math.max(0, u - 1)); await markRead([n.id]); }
  }
  async function allRead() {
    const c = tab === "all" ? undefined : tab;
    const now = new Date().toISOString();
    const affected = items.filter((n) => !n.read_at && (!c || n.category === c)).length;
    setItems((xs) => xs.map((x) => (!x.read_at && (!c || x.category === c) ? { ...x, read_at: now } : x)));
    setUnread((u) => (c ? Math.max(0, u - affected) : 0));
    await markAllRead(c);
  }

  const Icon = unread > 0 ? BellRing : BellIcon;
  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen((o) => !o)} aria-label={unread ? `${unread} unread notifications` : "Notifications"} aria-expanded={open} aria-haspopup="dialog"
        className={cn("relative inline-flex h-10 w-10 items-center justify-center rounded-full border text-ink transition-[background-color,border-color,transform] duration-150 active:scale-95",
          open ? "border-[var(--stroke-strong)] bg-[var(--glass-strong)]" : "border-[var(--stroke)] bg-[var(--glass)] hover:border-[var(--stroke-strong)]")}>
        <Icon size={19} className={ring || unread > 0 ? "bell-ring" : undefined} />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 min-w-[19px] rounded-full [background-image:var(--grad)] px-1 text-center text-[10px] font-semibold leading-[19px] tabular text-white shadow-[0_0_10px_rgba(139,92,246,0.8)] ring-2 ring-[var(--bg)]">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open && <div aria-hidden onClick={() => setOpen(false)} className="fixed inset-0 z-40 bg-black/70 sm:hidden" />}
      {open && (
        <div role="dialog" aria-label="Notifications"
          className="sheet pop-in fixed inset-x-3 top-[68px] z-50 flex max-h-[min(78dvh,640px)] flex-col overflow-hidden rounded-[22px] sm:absolute sm:inset-x-auto sm:right-0 sm:top-13 sm:w-[420px]">
          <div className="flex shrink-0 items-center justify-between gap-3 px-4 pt-4">
            <p className="font-display text-[18px] leading-none">Notifications{unread > 0 && <span className="ml-2 align-middle text-sm font-bold text-lagoon">{unread} new</span>}</p>
            <button onClick={allRead} disabled={!unreadIn(tab)} className="flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-bold text-lagoon hover:bg-[var(--glass)] disabled:opacity-40">
              <CheckCheck size={14} /> Mark all read
            </button>
          </div>
          <div className="no-scrollbar flex shrink-0 gap-1.5 overflow-x-auto px-4 py-3">
            {CATEGORIES.map((c) => {
              const n = unreadIn(c.k);
              return (
                <button key={c.k} onClick={() => setTab(c.k)} aria-pressed={tab === c.k}
                  className={cn("shrink-0 rounded-full px-3 py-1.5 text-xs font-bold transition-colors",
                    tab === c.k ? "bg-[var(--c-yellow)] text-[var(--c-ink)]" : "border border-[var(--stroke)] bg-[var(--glass)] text-muted hover:text-ink")}>
                  {c.l}{n > 0 && <span className={cn("ml-1.5 rounded-full px-1.5", tab === c.k ? "bg-current/10" : "bg-[rgba(139,92,246,0.18)] text-[var(--tint)]")}>{n}</span>}
                </button>
              );
            })}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto scroll-thin px-2 pb-2">
            <NoteList items={shown.slice(0, 30)} compact onOpen={openNote} onToggleRead={toggleRead} onDelete={del}
              empty={tab === "all" ? "Nothing yet. New jobs, replies and reminders show up here." : "Nothing in this category."} />
          </div>
          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--stroke)] px-4 py-3 text-sm">
            <Link href="/notifications" onClick={() => setOpen(false)} className="font-bold text-lagoon hover:underline">See all history →</Link>
            <Link href="/settings#notifications" onClick={() => setOpen(false)} className="flex items-center gap-1.5 text-muted hover:text-ink">
              <Settings2 size={15} /> Preferences
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
