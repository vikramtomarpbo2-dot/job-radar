"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { LayoutDashboard, BriefcaseBusiness, SquareKanban, UserRound, SlidersHorizontal, ChartNoAxesColumn, Search, Gauge, Ellipsis, Bell as BellIcon, X, ContactRound } from "lucide-react";
import { cn, timeAgo } from "@/lib/format";
import { APP_NAME } from "@/lib/brand";
import { Bell, type BellData } from "./bell";
import { BackgroundButton } from "./background-picker";
import { Companion } from "./companion";
import { CommandPalette, openCommand } from "./command";
import { LogoMark } from "./logo-mark";
import { SignOutButton } from "./sign-out";

type NavItem = { href: string; label: string; icon: React.ElementType };
const GROUPS: { label: string; items: NavItem[] }[] = [
  { label: "Workspace", items: [
    { href: "/", label: "Home", icon: LayoutDashboard },
    { href: "/jobs", label: "Jobs", icon: BriefcaseBusiness },
    { href: "/tracker", label: "Tracker", icon: SquareKanban },
    { href: "/contacts", label: "HR contacts", icon: ContactRound },
  ] },
  { label: "Grow", items: [
    { href: "/insights", label: "Insights", icon: ChartNoAxesColumn },
    { href: "/usage", label: "Usage & limits", icon: Gauge },
  ] },
  { label: "You", items: [
    { href: "/profile", label: "Profile", icon: UserRound },
    { href: "/settings", label: "Settings", icon: SlidersHorizontal },
  ] },
];
const TABS: NavItem[] = [
  { href: "/", label: "Home", icon: LayoutDashboard },
  { href: "/jobs", label: "Jobs", icon: BriefcaseBusiness },
  { href: "/contacts", label: "HR", icon: ContactRound },
  { href: "/tracker", label: "Tracker", icon: SquareKanban },
];
const MORE: NavItem[] = [
  { href: "/insights", label: "Insights", icon: ChartNoAxesColumn },
  { href: "/usage", label: "Usage & limits", icon: Gauge },
  { href: "/notifications", label: "Notifications", icon: BellIcon },
  { href: "/profile", label: "Profile", icon: UserRound },
  { href: "/settings", label: "Settings", icon: SlidersHorizontal },
];

export type LastScan = { at: string; errors: number } | null;

const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path.startsWith(href));

/** Scans rest for up to three hours at night (radar/pace.py); a longer silence means that something is wrong. */
const QUIET_HOURS = 5;

/** "Synced 2m ago", and whether scans have stopped; re-renders every minute so it never goes stale. */
function useSynced(scan: LastScan) {
  const [now, tick] = useState<number | null>(null);
  useEffect(() => {
    const look = () => tick(Date.now());
    const first = setTimeout(look, 0), id = setInterval(look, 60000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, []);
  return { synced: scan ? `Synced ${timeAgo(scan.at)}` : "Waiting for first scan",
    quiet: Boolean(scan && now && now - new Date(scan.at).getTime() > QUIET_HOURS * 3600_000) };
}

export function Logo({ className }: { className?: string }) {
  return (
    <Link href="/" className={cn("flex items-center gap-2.5", className)} aria-label={`${APP_NAME} home`}>
      <LogoMark className="rounded-[9px] shadow-[0_8px_24px_-10px_rgba(124,58,237,0.8)]" />
      <span className="font-display text-[17px] leading-none tracking-[-0.03em]">{APP_NAME}</span>
    </Link>
  );
}

function SearchTrigger({ className }: { className?: string }) {
  return (
    <button onClick={openCommand} className={cn("group flex items-center gap-2.5 rounded-[12px] border border-[var(--stroke)] bg-[rgb(var(--wash)/0.03)] px-3 py-2 text-left text-sm text-faint transition-colors hover:border-[var(--stroke-strong)] hover:text-muted", className)}>
      <Search size={16} />
      <span className="flex-1 truncate">Search jobs, pages…</span>
      <span className="kbd">⌘K</span>
    </button>
  );
}

function Avatar({ initial, className }: { initial?: string; className?: string }) {
  return (
    <span className={cn("grid shrink-0 place-items-center rounded-full [background-image:var(--grad)] font-display text-[15px] text-white shadow-[var(--glow-shadow)]", className ?? "h-9 w-9")}>
      {initial || "S"}
    </span>
  );
}

export function Shell({ children, newCount, lastScan, bell, initial, name }: {
  children: React.ReactNode; newCount: number; lastScan: LastScan; bell: BellData; initial?: string; name?: string;
}) {
  const path = usePathname();
  const { synced, quiet } = useSynced(lastScan);
  const [more, setMore] = useState(false);
  const badge = newCount > 99 ? "99+" : String(newCount);

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[264px_minmax(0,1fr)]">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh p-3 pr-0 lg:block">
        <div className="glass flex h-full flex-col rounded-[22px] p-3">
          <Logo className="px-2 pb-1 pt-2" />
          <SearchTrigger className="mt-5" />
          <nav aria-label="Main" className="mt-4 flex-1 space-y-5 overflow-y-auto no-scrollbar">
            {GROUPS.map((g) => (
              <div key={g.label}>
                <p className="eyebrow px-3 pb-1.5">{g.label}</p>
                <ul className="space-y-0.5">
                  {g.items.map(({ href, label, icon: Icon }) => {
                    const active = isActive(path, href);
                    return (
                      <li key={href}>
                        <Link href={href} aria-current={active ? "page" : undefined}
                          className={cn("group relative flex items-center gap-3 rounded-[12px] px-3 py-2.5 text-[14px] font-medium transition-colors",
                            active ? "bg-[rgb(var(--wash)/0.06)] text-ink" : "text-muted hover:bg-[rgb(var(--wash)/0.035)] hover:text-ink")}>
                          {active && <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full [background-image:var(--grad)] shadow-[0_0_12px_rgba(139,92,246,0.9)]" />}
                          <Icon size={18} className={active ? "text-[var(--tint-icon)]" : "text-faint group-hover:text-muted"} />
                          {label}
                          {href === "/jobs" && newCount > 0 && (
                            <span className="ml-auto rounded-full bg-[rgba(139,92,246,0.18)] px-2 py-0.5 text-[11px] font-semibold tabular text-[var(--tint)]">{badge}</span>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
          <div className="space-y-2 pt-3">
            <Link href="/usage" className="ring-grad block rounded-[16px] bg-[linear-gradient(150deg,rgba(139,92,246,0.16),rgba(34,211,238,0.05))] p-3.5 transition-transform hover:-translate-y-0.5">
              <p className="flex items-center gap-2 text-[13px] font-semibold"><span className={cn("live-dot", quiet || lastScan?.errors ? "live-dot-warn" : "")} /> {quiet ? "Scans have stopped" : "Radar is live"}</p>
              <p className="mt-1 text-xs text-muted" suppressHydrationWarning>{synced}{quiet ? " · see Usage" : " · hourly scans"}</p>
            </Link>
            <div className="flex items-center gap-2.5 rounded-[14px] px-2 py-2">
              <Avatar initial={initial} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold">{name || "You"}</span>
                <span className="block text-[11px] text-faint">Owner</span>
              </span>
              <SignOutButton iconOnly className="grid h-9 w-9 place-items-center rounded-[10px] text-faint transition-colors hover:bg-[var(--glass)] hover:text-ink" />
            </div>
          </div>
        </div>
      </aside>

      <div className="mx-auto w-full min-w-0 max-w-[1240px] px-4 pb-32 md:px-8 lg:pb-12">
        <header className="sticky top-0 z-30 -mx-4 flex items-center justify-between gap-3 bg-[linear-gradient(to_bottom,var(--fade)_78%,transparent)] px-4 pb-5 pt-3 md:-mx-8 md:px-8 lg:static lg:mx-0 lg:bg-none lg:px-0 lg:py-5">
          <div className="flex items-center gap-3 lg:hidden">
            <Link href="/profile" aria-label="Profile"><Avatar initial={initial} className="h-10 w-10" /></Link>
            <span className="font-display text-[17px] leading-none">{APP_NAME}</span>
          </div>
          <span className="hidden lg:block" />
          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-2 rounded-full border border-[var(--stroke)] px-3 py-1.5 text-xs text-muted xl:inline-flex" suppressHydrationWarning>
              <span className={cn("live-dot", lastScan?.errors ? "live-dot-warn" : "")} />{synced}
            </span>
            <button onClick={openCommand} aria-label="Search" className="grid h-10 w-10 place-items-center rounded-full border border-[var(--stroke)] bg-[var(--glass)] text-ink lg:hidden">
              <Search size={18} />
            </button>
            <BackgroundButton />
            <Bell initial={bell} />
          </div>
        </header>

        <main>{children}</main>
      </div>

      <Companion />
      <CommandPalette />

      {/* Mobile tab bar, with the page fading out behind it */}
      <div aria-hidden className="pointer-events-none fixed inset-x-0 bottom-0 z-30 h-28 bg-[linear-gradient(to_top,var(--fade)_30%,transparent)] lg:hidden" />
      <nav aria-label="Main" className="fixed inset-x-3 bottom-3 z-40 mx-auto flex max-w-md items-stretch justify-between rounded-[22px] border border-[var(--stroke-strong)] bg-[var(--dock-bg)] p-1.5 shadow-[0_20px_50px_-12px_var(--deep)] lg:hidden"
        style={{ marginBottom: "env(safe-area-inset-bottom)" }}>
        {TABS.map(({ href, label, icon: Icon }) => {
          const active = isActive(path, href);
          return (
            <Link key={href} href={href} aria-current={active ? "page" : undefined}
              className={cn("relative flex flex-1 flex-col items-center gap-1 rounded-[16px] py-2 text-[10.5px] font-medium transition-colors active:scale-95",
                active ? "bg-[var(--dock-active-bg)] text-[var(--dock-active-fg)]" : "text-[var(--dock-fg)]")}>
              <Icon size={20} className={active ? "text-[var(--tint-icon)]" : undefined} />
              {label}
              {href === "/jobs" && newCount > 0 && !active && <span className="absolute right-[22%] top-1.5 h-2 w-2 rounded-full bg-[var(--violet)] shadow-[0_0_8px_var(--violet)]" />}
            </Link>
          );
        })}
        <button onClick={() => setMore(true)} aria-label="More" aria-expanded={more}
          className={cn("flex flex-1 flex-col items-center gap-1 rounded-[16px] py-2 text-[10.5px] font-medium", MORE.some((m) => isActive(path, m.href)) ? "bg-[var(--dock-active-bg)] text-[var(--dock-active-fg)]" : "text-[var(--dock-fg)]")}>
          <Ellipsis size={20} />More
        </button>
      </nav>

      {more && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm lg:hidden" onClick={() => setMore(false)}>
          <div role="dialog" aria-label="More" className="sheet sheet-up absolute inset-x-0 bottom-0 rounded-t-[26px] p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-[var(--stroke-strong)]" />
            <div className="mb-3 flex items-center justify-between">
              <span className="flex items-center gap-2 text-xs text-muted" suppressHydrationWarning><span className="live-dot" />{synced}</span>
              <button onClick={() => setMore(false)} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-[var(--glass)]"><X size={18} /></button>
            </div>
            <ul className="grid grid-cols-2 gap-2">
              {MORE.map(({ href, label, icon: Icon }) => (
                <li key={href}>
                  <Link href={href} onClick={() => setMore(false)} className={cn("flex items-center gap-3 rounded-[16px] border p-3.5 text-[14px] font-medium",
                    isActive(path, href) ? "border-[rgba(167,139,250,0.4)] bg-[rgba(139,92,246,0.14)]" : "border-[var(--stroke)] bg-[var(--glass)]")}>
                    <Icon size={18} className="text-[var(--tint-icon)]" />{label}
                  </Link>
                </li>
              ))}
              <li>
                <button onClick={() => { setMore(false); openCommand(); }} className="flex w-full items-center gap-3 rounded-[16px] border border-[var(--stroke)] bg-[var(--glass)] p-3.5 text-[14px] font-medium">
                  <Search size={18} className="text-[var(--tint-icon)]" />Search
                </button>
              </li>
              <li>
                <SignOutButton className="flex w-full items-center gap-3 rounded-[16px] border border-[var(--stroke)] bg-[var(--glass)] p-3.5 text-[14px] font-medium text-rose [&>svg]:mr-0" />
              </li>
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

