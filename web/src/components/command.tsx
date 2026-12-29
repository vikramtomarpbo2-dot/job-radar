"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { LayoutDashboard, BriefcaseBusiness, SquareKanban, ContactRound, ChartNoAxesColumn, Gauge, UserRound, SlidersHorizontal, Bell, Search,
  Inbox, Bookmark, Sparkles, Radar, LogOut, CornerDownLeft, Bot, BellRing, Palette } from "lucide-react";
import { createClient } from "@/lib/db/client";
import { cn } from "@/lib/format";
import { askSky } from "./companion";

type Item = { id: string; label: string; hint?: string; group: string; icon: React.ElementType; keys?: string; run: () => void | Promise<void> };

/** Opens the command palette from any button. */
export function openCommand() {
  window.dispatchEvent(new Event("sr-command"));
}

/** ⌘K / Ctrl+K: jump to any page, search jobs, ask Sky or start a scan, all from the keyboard. */
export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [note, setNote] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((o) => !o); }
      else if (e.key === "Escape") setOpen(false);
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("sr-command", onOpen);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("sr-command", onOpen); };
  }, []);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => input.current?.focus(), 10);
    document.body.style.overflow = "hidden";
    return () => { clearTimeout(t); document.body.style.overflow = ""; };
  }, [open]);

  const close = () => { setOpen(false); setQ(""); setSel(0); setNote(""); };
  const go = (href: string) => () => { close(); router.push(href); };

  const items = useMemo<Item[]>(() => [
    { id: "home", group: "Go to", label: "Home", icon: LayoutDashboard, run: go("/") },
    { id: "jobs", group: "Go to", label: "All jobs", icon: BriefcaseBusiness, run: go("/jobs") },
    { id: "new", group: "Go to", label: "New jobs to review", icon: Inbox, run: go("/jobs?status=new&sort=new") },
    { id: "cards", group: "Go to", label: "Swipe through new jobs", hint: "Card view", icon: Sparkles, run: go("/jobs?view=cards&status=new") },
    { id: "saved", group: "Go to", label: "Saved jobs", icon: Bookmark, run: go("/jobs?status=saved") },
    { id: "tracker", group: "Go to", label: "Tracker", hint: "Applications pipeline", icon: SquareKanban, run: go("/tracker") },
    { id: "contacts", group: "Go to", label: "HR contacts", hint: "Who to message today", icon: ContactRound, run: go("/contacts") },
    { id: "insights", group: "Go to", label: "Insights", icon: ChartNoAxesColumn, run: go("/insights") },
    { id: "usage", group: "Go to", label: "Usage & limits", icon: Gauge, run: go("/usage") },
    { id: "notes", group: "Go to", label: "Notifications", icon: Bell, run: go("/notifications") },
    { id: "profile", group: "Go to", label: "Profile & CV", icon: UserRound, run: go("/profile") },
    { id: "settings", group: "Go to", label: "Settings", hint: "What and where to search", icon: SlidersHorizontal, run: go("/settings") },
    { id: "look", group: "Go to", label: "Change background", hint: "Black, white, transparent", icon: Palette, run: go("/settings#background") },
    { id: "apply", group: "Go to", label: "Auto-apply settings", icon: Bot, run: go("/settings#auto-apply") },
    { id: "prefs", group: "Go to", label: "Notification preferences", icon: BellRing, run: go("/settings#notifications") },
    { id: "sky", group: "Actions", label: "Ask Sky", hint: "Your AI assistant", icon: Sparkles, run: () => { close(); askSky(q.trim() || undefined); } },
    {
      id: "scan", group: "Actions", label: "Scan for new jobs now", icon: Radar, run: async () => {
        setNote("Starting a scan…");
        const r = await fetch("/api/scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scan: "quick" }) }).catch(() => null);
        const d = r ? await r.json().catch(() => ({})) : {};
        setNote(r?.ok ? "Scan started. New jobs appear in a few minutes." : r?.status === 409 ? "A scan is already running." : (d.error ?? "Couldn't start a scan."));
      },
    },
    { id: "out", group: "Actions", label: "Sign out", icon: LogOut, run: async () => { await createClient().auth.signOut().catch(() => null); window.location.href = "/login"; } },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [q]);

  const term = q.trim().toLowerCase();
  const shown = useMemo(() => {
    const hits = term ? items.filter((i) => `${i.label} ${i.hint ?? ""}`.toLowerCase().includes(term)) : items;
    return term ? [{ id: "search", group: "Search", label: `Search jobs for “${q.trim()}”`, icon: Search, run: go(`/jobs?q=${encodeURIComponent(q.trim())}`) } as Item, ...hits] : hits;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, term]);

  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" }); }, [sel]);

  if (!open) return null;
  const groups = [...new Set(shown.map((i) => i.group))];
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/60 px-3 pt-[12vh] backdrop-blur-sm" onMouseDown={close}>
      <div role="dialog" aria-label="Command palette" className="sheet pop-in w-full max-w-[580px] overflow-hidden rounded-[20px]" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-[var(--stroke)] px-4">
          <Search size={18} className="shrink-0 text-faint" />
          <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setSel(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(shown.length - 1, s + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
              else if (e.key === "Enter") { e.preventDefault(); shown[sel]?.run(); }
            }}
            placeholder="Search jobs, pages and actions…" aria-label="Search" className="h-14 w-full bg-transparent text-[15px] outline-none placeholder:text-faint focus-visible:outline-none" />
          <span className="kbd">esc</span>
        </div>
        <ul ref={list} className="max-h-[min(56dvh,420px)] overflow-y-auto scroll-thin p-2" role="listbox">
          {groups.map((g) => (
            <li key={g}>
              <p className="eyebrow px-3 pb-1.5 pt-3">{g}</p>
              <ul>
                {shown.map((it, i) => it.group !== g ? null : (
                  <li key={it.id} data-i={i} role="option" aria-selected={i === sel}>
                    <button onMouseEnter={() => setSel(i)} onClick={() => it.run()}
                      className={cn("flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left text-[14px] transition-colors",
                        i === sel ? "bg-[rgba(139,92,246,0.16)] text-ink" : "text-muted")}>
                      <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-[10px] border", i === sel ? "border-[rgba(167,139,250,0.4)] text-[var(--tint)]" : "border-[var(--stroke)]")}>
                        <it.icon size={16} />
                      </span>
                      <span className="min-w-0 flex-1 truncate font-medium">{it.label}{it.hint && <span className="ml-2 font-normal text-faint">{it.hint}</span>}</span>
                      {i === sel && <CornerDownLeft size={15} className="text-faint" />}
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
          {shown.length === 0 && <li className="px-3 py-8 text-center text-sm text-muted">Nothing matches.</li>}
        </ul>
        <div className="flex items-center justify-between gap-3 border-t border-[var(--stroke)] px-4 py-2.5 text-xs text-faint">
          <span role="status">{note || "Tip: type a role or company and press Enter to search jobs."}</span>
          <span className="hidden items-center gap-1 sm:flex"><span className="kbd">↑</span><span className="kbd">↓</span> move <span className="kbd">↵</span> open</span>
        </div>
      </div>
    </div>
  );
}
