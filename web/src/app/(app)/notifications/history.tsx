"use client";
import Link from "next/link";
import { useState } from "react";
import { CheckCheck, Trash2, Settings2 } from "lucide-react";
import { Panel, btn } from "@/components/ui";
import { NoteList } from "@/components/note-list";
import { CATEGORIES, markAllRead, markRead, removeNotes, type Category, type Note } from "@/lib/notifications";
import { cn } from "@/lib/format";

/** Full notification history with categories, unread filter and bulk actions. */
export function History({ initial }: { initial: Note[] }) {
  const [items, setItems] = useState(initial);
  const [tab, setTab] = useState<Category | "all">("all");
  const [onlyUnread, setOnlyUnread] = useState(false);
  const inTab = items.filter((n) => tab === "all" || n.category === tab);
  const shown = onlyUnread ? inTab.filter((n) => !n.read_at) : inTab;
  const now = () => new Date().toISOString();

  async function toggle(n: Note) {
    const read = !n.read_at;
    setItems((xs) => xs.map((x) => (x.id === n.id ? { ...x, read_at: read ? now() : null } : x)));
    await markRead([n.id], read);
  }
  async function del(n: Note) { setItems((xs) => xs.filter((x) => x.id !== n.id)); await removeNotes([n.id]); }
  async function open(n: Note) { if (!n.read_at) { setItems((xs) => xs.map((x) => (x.id === n.id ? { ...x, read_at: now() } : x))); await markRead([n.id]); } }
  async function allRead() {
    const c = tab === "all" ? undefined : tab;
    setItems((xs) => xs.map((x) => (!x.read_at && (!c || x.category === c) ? { ...x, read_at: now() } : x)));
    await markAllRead(c);
  }
  async function clearRead() {
    const ids = inTab.filter((n) => n.read_at).map((n) => n.id);
    if (!ids.length || !confirm(`Delete ${ids.length} read notification${ids.length === 1 ? "" : "s"}?`)) return;
    setItems((xs) => xs.filter((x) => !ids.includes(x.id)));
    await removeNotes(ids);
  }

  return (
    <Panel className="p-3 md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
          {CATEGORIES.map((c) => {
            const n = items.filter((x) => !x.read_at && (c.k === "all" || x.category === c.k)).length;
            return (
              <button key={c.k} onClick={() => setTab(c.k)} aria-pressed={tab === c.k}
                className={cn("shrink-0 rounded-full px-3.5 py-2 text-sm font-bold", tab === c.k ? "btn-grad" : "bg-[var(--glass)] text-muted hover:text-ink")}>
                {c.l}{n > 0 && <span className="ml-1.5 opacity-80">{n}</span>}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 rounded-full bg-[var(--glass)] px-3 py-2 text-sm font-semibold text-muted">
            <input type="checkbox" checked={onlyUnread} onChange={(e) => setOnlyUnread(e.target.checked)} /> Unread only
          </label>
          <button onClick={allRead} className={cn(btn.base, btn.soft, "py-2")}><CheckCheck size={15} /> Mark all read</button>
          <button onClick={clearRead} className={cn(btn.base, btn.soft, "py-2")}><Trash2 size={15} /> Delete read</button>
          <Link href="/settings#notifications" className={cn(btn.base, btn.soft, "py-2")}><Settings2 size={15} /> Preferences</Link>
        </div>
      </div>
      <div className="mt-4">
        <NoteList items={shown} onOpen={open} onToggleRead={toggle} onDelete={del}
          empty={onlyUnread ? "No unread notifications here." : "No notifications yet. They appear after your next scan."} />
      </div>
    </Panel>
  );
}
