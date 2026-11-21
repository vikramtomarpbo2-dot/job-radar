"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { LayoutDashboard, BriefcaseBusiness, SquareKanban, UserRound, SlidersHorizontal, Sun, Moon, LogOut, ChartNoAxesColumn, Search } from "lucide-react";
import { cn, timeAgo } from "@/lib/format";
import { Bell, type BellData } from "./bell";

const NAV = [
  { href: "/", label: "Dashboard", short: "Home", icon: LayoutDashboard, color: "var(--c-violet)" },
  { href: "/jobs", label: "Jobs", short: "Jobs", icon: BriefcaseBusiness, color: "var(--c-pink)" },
  { href: "/tracker", label: "Tracker", short: "Tracker", icon: SquareKanban, color: "var(--c-orange)" },
  { href: "/insights", label: "Insights", short: "Insights", icon: ChartNoAxesColumn, color: "var(--c-sky)" },
  { href: "/profile", label: "Profile", short: "Profile", icon: UserRound, color: "var(--c-mint)" },
  { href: "/settings", label: "Settings", short: "Settings", icon: SlidersHorizontal, color: "var(--c-yellow)" },
];

export type LastScan = { at: string; errors: number } | null;

/** "Synced 2h ago" pill; re-renders every minute so it never goes stale. */
function SyncPill({ scan, className }: { scan: LastScan; className?: string }) {
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 60000); return () => clearInterval(id); }, []);
  const label = scan ? `Synced ${timeAgo(scan.at)}` : "Waiting for first scan";
  return (
    <span title={scan ? `Last scan ${new Date(scan.at).toLocaleString()}${scan.errors ? ` · ${scan.errors} source error(s)` : ""}. Scans run every hour; the full scan is at 8 AM Oman time.` : undefined}
      className={cn("items-center gap-2 whitespace-nowrap rounded-full border-[1.5px] border-[var(--stroke-strong)] bg-surface px-3 py-1.5 text-xs font-medium text-muted", className ?? "inline-flex")}>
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

const iconBtn = "inline-flex h-10 w-10 items-center justify-center rounded-full border-2 border-transparent text-muted transition-[transform,background-color,border-color] duration-200 hover:-rotate-6 hover:border-[var(--edge)] hover:bg-surface hover:text-ink";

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

export function Logo({ className }: { className?: string }) {
  return (
    <Link href="/" className={cn("wiggle-hover flex items-center gap-2.5", className)}>
      <img src="/icon.svg" alt="" width={38} height={38} className="wiggle-target rounded-[12px]" />
      <span className="font-display text-[21px] leading-none">Job Finder</span>
    </Link>
  );
}

function QuickSearch() {
  return (
    <form action="/jobs" role="search" className="relative hidden w-full max-w-sm md:block">
      <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
      <input name="q" className="field rounded-full py-2 pl-10" placeholder="Search jobs, companies, cities…" aria-label="Search jobs" />
    </form>
  );
}

function NewBadge({ n }: { n: number }) {
  return <span className="ml-auto rounded-full border-[1.5px] border-[var(--c-ink)] bg-[var(--c-yellow)] px-2 py-px text-[11px] font-bold tabular text-[var(--c-ink)]">{n > 99 ? "99+" : n}</span>;
}

export function Shell({ children, newCount, lastScan, bell }: { children: React.ReactNode; newCount: number; lastScan: LastScan; bell: BellData }) {
  const path = usePathname();
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[264px_minmax(0,1fr)]">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh p-4 pr-0 lg:block">
        <div className="glass flex h-full flex-col rounded-[28px] p-4">
          <Logo className="px-1 pt-1" />
          <nav aria-label="Main" className="mt-8 flex flex-col gap-1.5">
            {NAV.map(({ href, label, icon: Icon, color }) => {
              const active = isActive(path, href);
              return (
                <Link key={href} href={href} aria-current={active ? "page" : undefined}
                  className={cn("wiggle-hover group flex items-center gap-3 rounded-[16px] border-2 px-2 py-1.5 text-[15px] font-semibold transition-[transform,background-color,border-color,box-shadow] duration-300 ease-[cubic-bezier(.34,1.56,.64,1)]",
                    active ? "border-[var(--edge)] bg-[var(--glass)] text-ink shadow-[3px_3px_0_var(--edge-shadow)]"
                      : "border-transparent text-muted hover:translate-x-1 hover:text-ink")}>
                  <span className="wiggle-target grid h-9 w-9 shrink-0 place-items-center rounded-[11px] border-2"
                    style={active ? { background: color, borderColor: "var(--c-ink)", color: "var(--c-ink)" }
                      : { background: `color-mix(in srgb, ${color} 22%, transparent)`, borderColor: "transparent", color: `color-mix(in srgb, ${color} 55%, var(--text))` }}>
                    <Icon size={18} strokeWidth={2.2} />
                  </span>
                  {label}
                  {href === "/jobs" && newCount > 0 && <NewBadge n={newCount} />}
                </Link>
              );
            })}
          </nav>
          <div className="mt-auto space-y-3">
            <div className="tile tile-yellow rounded-[18px] p-3.5 text-sm">
              <p className="font-display text-[17px] leading-tight">Radar is on 📡</p>
              <p className="muted-ink mt-1 text-xs leading-snug">Scans every hour. Full sweep at 8 AM Oman time.</p>
            </div>
            <SyncPill scan={lastScan} className="flex w-full justify-center" />
            <div className="flex items-center justify-between">
              <ThemeToggle />
              <form action="/auth/signout" method="post">
                <button className={cn(iconBtn, "w-auto gap-2 px-3 text-sm font-semibold hover:rotate-0")}>
                  <LogOut size={16} /> Sign out
                </button>
              </form>
            </div>
          </div>
        </div>
      </aside>

      <div className="mx-auto w-full min-w-0 max-w-[1200px] px-4 pb-28 md:px-8 lg:pb-12">
        <header className="flex items-center justify-between gap-3 py-4 md:py-5">
          <Logo className="lg:hidden" />
          {path !== "/jobs" ? <QuickSearch /> : <span className="hidden md:block" />}
          <div className="flex items-center gap-1.5">
            <SyncPill scan={lastScan} className="hidden min-[400px]:inline-flex lg:hidden" />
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
      <nav aria-label="Main" className="glass fixed inset-x-3 bottom-3 z-40 mx-auto flex max-w-xl justify-around rounded-[24px] px-1.5 py-1.5 lg:hidden"
        style={{ paddingBottom: "max(0.375rem, env(safe-area-inset-bottom))" }}>
        {NAV.map(({ href, short, icon: Icon, color }) => {
          const active = isActive(path, href);
          return (
            <Link key={href} href={href} aria-current={active ? "page" : undefined}
              className={cn("relative flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-2xl px-0.5 py-1 text-[10.5px] font-semibold", active ? "text-ink" : "text-faint")}>
              <span className={cn("grid h-8 w-11 place-items-center rounded-full border-2 transition-transform duration-300 ease-[cubic-bezier(.34,1.56,.64,1)]",
                active ? "-translate-y-0.5 scale-105 border-[var(--c-ink)] text-[var(--c-ink)]" : "border-transparent")}
                style={active ? { background: color } : undefined}>
                <Icon size={19} strokeWidth={2.2} />
              </span>
              {short}
              {href === "/jobs" && newCount > 0 && <span className="absolute right-2 top-0.5 h-2.5 w-2.5 rounded-full border-[1.5px] border-[var(--c-ink)] bg-[var(--c-yellow)]" />}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
