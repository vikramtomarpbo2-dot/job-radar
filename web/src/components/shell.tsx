"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { LayoutDashboard, BriefcaseBusiness, SquareKanban, UserRound, SlidersHorizontal, Sun, Moon, LogOut, ChartNoAxesColumn, Search, Gauge } from "lucide-react";
import { cn, timeAgo } from "@/lib/format";
import { APP_NAME } from "@/lib/brand";
import { Bell, type BellData } from "./bell";
import { Companion } from "./companion";

const NAV = [
  { href: "/", label: "Home", icon: LayoutDashboard, dock: true },
  { href: "/jobs", label: "Jobs", icon: BriefcaseBusiness, dock: true },
  { href: "/tracker", label: "Tracker", icon: SquareKanban, dock: true },
  { href: "/insights", label: "Insights", icon: ChartNoAxesColumn, dock: true },
  { href: "/usage", label: "Usage & limits", icon: Gauge, dock: true },
  { href: "/profile", label: "Profile", icon: UserRound, dock: false },
  { href: "/settings", label: "Settings", icon: SlidersHorizontal, dock: true },
];

export type LastScan = { at: string; errors: number } | null;

/** "Synced 2h ago" pill; re-renders every minute so it never goes stale. */
function SyncPill({ scan, className }: { scan: LastScan; className?: string }) {
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 60000); return () => clearInterval(id); }, []);
  const label = scan ? `Synced ${timeAgo(scan.at)}` : "Waiting for first scan";
  return (
    <span title={scan ? `Last scan ${new Date(scan.at).toLocaleString()}${scan.errors ? ` · ${scan.errors} source error(s)` : ""}. Scans run every hour; the full scan is at 8 AM Oman time.` : undefined}
      className={cn("items-center gap-2 whitespace-nowrap rounded-full bg-[var(--glass)] px-3 py-1.5 text-xs font-medium text-muted", className ?? "inline-flex")}>
      <span className={cn("live-dot", scan?.errors ? "live-dot-warn" : "")} />
      <span suppressHydrationWarning>{label}</span>
    </span>
  );
}

const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path.startsWith(href));

const subscribeTheme = (cb: () => void) => {
  window.addEventListener("jf-theme", cb);
  return () => window.removeEventListener("jf-theme", cb);
};
const readTheme = () => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");

export const iconBtn = "inline-flex h-11 w-11 items-center justify-center rounded-full bg-[var(--surface)] text-ink shadow-[var(--shadow)] transition-[background-color,transform] duration-150 hover:bg-[var(--glass)] active:scale-95";

export function ThemeToggle({ className }: { className?: string }) {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, () => "light");
  function toggle() {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("jf-theme", next); } catch {}
    window.dispatchEvent(new Event("jf-theme"));
  }
  const Icon = theme === "dark" ? Sun : Moon;
  return (
    <button onClick={toggle} aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"} className={cn(iconBtn, className)}>
      <Icon size={18} />
    </button>
  );
}

export function Logo({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <Link href="/" className={cn("flex items-center gap-2.5", className)}>
      <img src="/icon-192.png" alt="" width={42} height={42} className="rounded-[14px] shadow-[0_6px_16px_-8px_rgba(76,155,245,0.6)]" />
      {!compact && <span className="font-display text-[19px] leading-tight">{APP_NAME}</span>}
    </Link>
  );
}

function QuickSearch() {
  return (
    <form action="/jobs" role="search" className="relative hidden w-full max-w-sm md:block">
      <Search size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-faint" />
      <input name="q" className="field rounded-full py-2.5 pl-11" placeholder="Search jobs, companies, cities…" aria-label="Search jobs" />
    </form>
  );
}

export function Shell({ children, newCount, lastScan, bell, initial }: {
  children: React.ReactNode; newCount: number; lastScan: LastScan; bell: BellData; initial?: string;
}) {
  const path = usePathname();
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[272px_minmax(0,1fr)]">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh p-4 pr-0 lg:block">
        <div className="glass flex h-full flex-col rounded-[30px] p-4">
          <Logo className="px-1 pt-1" />
          <nav aria-label="Main" className="mt-8 flex flex-col gap-1">
            {NAV.map(({ href, label, icon: Icon }) => {
              const active = isActive(path, href);
              return (
                <Link key={href} href={href} aria-current={active ? "page" : undefined}
                  className={cn("group flex items-center gap-3 rounded-full py-1.5 pl-1.5 pr-3 text-[15px] font-bold transition-colors",
                    active ? "btn-grad" : "text-muted hover:bg-[var(--glass)] hover:text-ink")}>
                  <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors",
                    active ? "bg-white/25 text-white" : "bg-[var(--glass)] text-ink group-hover:bg-[var(--glass-strong)]")}>
                    <Icon size={17} />
                  </span>
                  {label}
                  {href === "/jobs" && newCount > 0 && (
                    <span className={cn("ml-auto rounded-full px-2 py-px text-[11px] font-bold tabular",
                      active ? "bg-white/25 text-white" : "bg-[var(--rose)] text-white")}>{newCount > 99 ? "99+" : newCount}</span>
                  )}
                </Link>
              );
            })}
          </nav>
          <div className="mt-auto space-y-3">
            <Link href="/usage" className="tile tile-violet block rounded-[22px] p-4 transition-transform hover:-translate-y-0.5">
              <p className="flex items-center gap-2 font-display text-[16px] leading-tight"><span className="live-dot" /> Radar is on</p>
              <p className="muted-ink mt-1 text-xs leading-snug">Scans every hour, full sweep at 8 AM Oman time. See usage and limits →</p>
            </Link>
            <SyncPill scan={lastScan} className="flex w-full justify-center" />
            <div className="flex items-center justify-between">
              <ThemeToggle />
              <form action="/auth/signout" method="post">
                <button className="inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-medium text-muted transition-colors hover:bg-[var(--glass)] hover:text-ink">
                  <LogOut size={16} /> Sign out
                </button>
              </form>
            </div>
          </div>
        </div>
      </aside>

      <div className="mx-auto w-full min-w-0 max-w-[1200px] px-4 pb-32 md:px-8 lg:pb-12">
        <header className="flex items-center justify-between gap-3 py-4 md:py-5">
          <div className="flex items-center gap-3 lg:hidden">
            <Link href="/profile" aria-label="Profile"
              className="btn-grad grid h-11 w-11 place-items-center rounded-full font-display text-lg">{initial || "S"}</Link>
            <Logo compact />
          </div>
          {path !== "/jobs" ? <QuickSearch /> : <span className="hidden md:block" />}
          <div className="flex items-center gap-2">
            <SyncPill scan={lastScan} className="hidden min-[420px]:inline-flex lg:hidden" />
            <Bell initial={bell} />
            <ThemeToggle className="lg:hidden" />
            <form action="/auth/signout" method="post" className="hidden md:block lg:hidden">
              <button aria-label="Sign out" title="Sign out" className={iconBtn}><LogOut size={18} /></button>
            </form>
          </div>
        </header>

        <main>{children}</main>
      </div>

      {/* Mobile dock */}
      <Companion />
      <nav aria-label="Main" className="fixed inset-x-4 bottom-4 z-40 mx-auto flex max-w-md items-center justify-between rounded-full border border-[var(--stroke)] bg-[var(--dock-bg)] p-2 shadow-[0_18px_40px_-16px_rgba(56,99,170,0.55)] backdrop-blur-xl lg:hidden"
        style={{ marginBottom: "env(safe-area-inset-bottom)" }}>
        {NAV.filter((n) => n.dock).map(({ href, label, icon: Icon }) => {
          const active = isActive(path, href);
          return (
            <Link key={href} href={href} aria-current={active ? "page" : undefined} aria-label={label}
              className={cn("relative grid h-12 w-12 place-items-center rounded-full transition-[background-color,transform] duration-200 active:scale-90",
                active ? "bg-[var(--dock-active-bg)] text-[var(--dock-active-fg)] shadow-[var(--glow-shadow)]" : "text-[var(--dock-fg)]")}>
              <Icon size={20} />
              <span className="sr-only">{label}</span>
              {href === "/jobs" && newCount > 0 && !active && <span className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-[var(--rose)]" />}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
