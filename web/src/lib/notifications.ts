import { createClient } from "@/lib/db/client";
import { chunks } from "@/lib/db/chunks";

export type Category = "jobs" | "applications" | "interviews" | "assistant" | "system";
export type Priority = "low" | "normal" | "high";
export type Note = { id: string; created_at: string; category: Category; kind: string; priority: Priority; title: string;
  body: string | null; href: string | null; read_at: string | null };
export type NotifyPrefs = { categories: Record<Category, boolean>; sound: boolean; vibrate: boolean; browser: boolean; min_priority: Priority };

export const NOTE_COLS = "id,created_at,category,kind,priority,title,body,href,read_at";
export const DEFAULT_PREFS: NotifyPrefs = {
  categories: { jobs: true, applications: true, interviews: true, assistant: true, system: true },
  sound: true, vibrate: true, browser: false, min_priority: "normal",
};
export const CATEGORIES: { k: Category | "all"; l: string }[] = [
  { k: "all", l: "All" }, { k: "jobs", l: "Jobs" }, { k: "applications", l: "Applications" },
  { k: "interviews", l: "Interviews" }, { k: "assistant", l: "AI Assistant" }, { k: "system", l: "System" },
];
const RANK: Record<Priority, number> = { low: 0, normal: 1, high: 2 };

export const prefsOf = (raw: unknown): NotifyPrefs => {
  const p = (raw ?? {}) as Partial<NotifyPrefs>;
  return { ...DEFAULT_PREFS, ...p, categories: { ...DEFAULT_PREFS.categories, ...(p.categories ?? {}) } };
};

/** Should this notification make noise / pop up, given the preferences? (It's always listed.) */
export const alerts = (n: Note, p: NotifyPrefs) => p.categories[n.category] !== false && RANK[n.priority] >= RANK[p.min_priority];

export async function markRead(ids: string[], read = true) {
  if (!ids.length) return;
  const at = read ? new Date().toISOString() : null;
  await Promise.all(chunks(ids).map((part) => createClient().from("notifications").update({ read_at: at }).in("id", part)));
}
export async function markAllRead(category?: Category) {
  let q = createClient().from("notifications").update({ read_at: new Date().toISOString() }).is("read_at", null);
  if (category) q = q.eq("category", category);
  await q;
}
export async function removeNotes(ids: string[]) {
  if (!ids.length) return;
  await Promise.all(chunks(ids).map((part) => createClient().from("notifications").delete().in("id", part)));
}
export async function savePrefs(p: NotifyPrefs) {
  return createClient().from("settings").update({ notify_prefs: p }).eq("id", 1);
}

/** A soft two-note chime made with Web Audio (no sound file needed). */
export function chime(high = false) {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const notes = high ? [880, 1175, 1568] : [784, 1047];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = f;
      const t = ctx.currentTime + i * 0.12;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.12, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.4);
    });
    setTimeout(() => ctx.close(), 1200);
  } catch {}
}
