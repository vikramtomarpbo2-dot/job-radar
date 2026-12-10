"use client";
import Link from "next/link";
import { BriefcaseBusiness, Send, CalendarClock, Sparkles, Settings2, Check, X, Undo2 } from "lucide-react";
import type { Category, Note } from "@/lib/notifications";
import { cn, timeAgo } from "@/lib/format";

const ICON: Record<Category, React.ReactNode> = {
  jobs: <BriefcaseBusiness size={17} />, applications: <Send size={17} />, interviews: <CalendarClock size={17} />,
  assistant: <Sparkles size={17} />, system: <Settings2 size={17} />,
};
const TINT: Record<Category, string> = {
  jobs: "bg-[linear-gradient(150deg,#e3f1ff,#bcdcff)]", applications: "bg-[linear-gradient(150deg,#ecfcf5,#c9f1e0)]",
  interviews: "bg-[linear-gradient(150deg,#fff0f6,#ffd3e4)]", assistant: "bg-[linear-gradient(150deg,#f3efff,#ddd3ff)]",
  system: "bg-[linear-gradient(150deg,#f4f6fa,#e1e6ef)]",
};

/** One list used by the bell panel and the Notifications page. */
export function NoteList({ items, onOpen, onToggleRead, onDelete, compact, empty }: {
  items: Note[]; onOpen: (n: Note) => void; onToggleRead: (n: Note) => void; onDelete: (n: Note) => void; compact?: boolean; empty?: string;
}) {
  if (!items.length) return <p className="px-3 py-10 text-center text-sm text-muted">{empty ?? "You're all caught up."}</p>;
  return (
    <ul className="space-y-1.5">
      {items.map((n) => {
        const unread = !n.read_at;
        const body = (
          <>
            <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-full text-[var(--c-ink)]", TINT[n.category])}>{ICON[n.category]}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className={cn("min-w-0 truncate text-[14px]", unread ? "font-bold" : "font-medium text-muted")}>{n.title}</span>
                {n.priority === "high" && <span className="shrink-0 rounded-full bg-[color-mix(in_srgb,var(--rose)_14%,transparent)] px-1.5 py-px text-[10px] font-bold uppercase text-rose">Important</span>}
              </span>
              {n.body && <span className={cn("block text-[13px] text-muted", compact ? "line-clamp-2" : "line-clamp-3")}>{n.body}</span>}
              <span className="mt-0.5 block text-[11px] text-faint" suppressHydrationWarning>{timeAgo(n.created_at)}</span>
            </span>
          </>
        );
        return (
          <li key={n.id} className={cn("group relative flex items-start gap-2 rounded-[20px] p-2.5 transition-colors", unread ? "bg-[var(--glass)]" : "hover:bg-[var(--glass)]")}>
            {n.href ? (
              <Link href={n.href} onClick={() => onOpen(n)} className="flex min-w-0 flex-1 items-start gap-3">{body}</Link>
            ) : (
              <button onClick={() => onOpen(n)} className="flex min-w-0 flex-1 items-start gap-3 text-left">{body}</button>
            )}
            <span className="flex shrink-0 flex-col items-center gap-1">
              {unread && <span className="mt-1 h-2.5 w-2.5 rounded-full bg-[var(--lagoon)]" aria-label="Unread" />}
              <span className="flex gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                <button onClick={() => onToggleRead(n)} aria-label={unread ? "Mark as read" : "Mark as unread"} title={unread ? "Mark as read" : "Mark as unread"}
                  className="grid h-7 w-7 place-items-center rounded-full text-faint hover:bg-[var(--surface)] hover:text-ink">
                  {unread ? <Check size={14} /> : <Undo2 size={14} />}
                </button>
                <button onClick={() => onDelete(n)} aria-label="Delete" title="Delete"
                  className="grid h-7 w-7 place-items-center rounded-full text-faint hover:bg-[var(--surface)] hover:text-rose"><X size={14} /></button>
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
