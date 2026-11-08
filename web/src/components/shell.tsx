"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { LayoutDashboard, BriefcaseBusiness, SquareKanban, UserRound, SlidersHorizontal, Sun, Moon, LogOut } from "lucide-react";
import { cn } from "@/lib/format";

const NAV = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/jobs", label: "Jobs", icon: BriefcaseBusiness },
  { href: "/tracker", label: "Tracker", icon: SquareKanban },
  { href: "/profile", label: "Profile", icon: UserRound },
  { href: "/settings", label: "Settings", icon: SlidersHorizontal },
];

function isActive(path: string, href: string) {
  return href === "/" ? path === "/" : path.startsWith(href);
}

const subscribeTheme = (cb: () => void) => {
  window.addEventListener("jf-theme", cb);
  return () => window.removeEventListener("jf-theme", cb);
};
const readTheme = () => (document.documentElement.dataset.theme === "light" ? "light" : "dark");

function ThemeToggle({ compact }: { compact?: boolean }) {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, () => "dark");
  function toggle() {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("jf-theme", next); } catch {}
    window.dispatchEvent(new Event("jf-theme"));
  }
  const Icon = theme === "dark" ? Sun : Moon;
  return (
    <button onClick={toggle} className={cn("flex items-center gap-3 rounded-2xl text-sm text-muted hover:text-ink", compact ? "p-2" : "px-3 py-2.5")}
      aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}>
      <Icon size={18} />
      {!compact && (theme === "dark" ? "Light mode" : "Dark mode")}
    </button>
  );
}

export function Shell({ children, newCount }: { children: React.ReactNode; newCount: number }) {
  const path = usePathname();
  return (
    <div className="mx-auto flex min-h-dvh max-w-[1440px] gap-6 px-3 pb-28 pt-3 md:px-6 md:pb-6 md:pt-6">
      {/* Desktop sidebar */}
      <aside className="glass sticky top-6 hidden h-[calc(100dvh-3rem)] w-[232px] shrink-0 flex-col rounded-[28px] p-4 md:flex">
        <Link href="/" className="mb-8 flex items-center gap-3 px-2 pt-1">
          <img src="/icon.svg" alt="" width={36} height={36} className="rounded-xl" />
          <span className="font-display text-xl font-semibold tracking-tight">Job Finder</span>
        </Link>
        <nav className="flex flex-col gap-1" aria-label="Main">
          {NAV.map(({ href, label, icon: Icon }) => {
            const active = isActive(path, href);
            return (
              <Link key={href} href={href} aria-current={active ? "page" : undefined}
                className={cn("flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm transition-colors",
                  active ? "glass-strong text-ink" : "text-muted hover:text-ink")}>
                <Icon size={18} className={active ? "text-lagoon" : undefined} />
                <span className="flex-1">{label}</span>
                {href === "/jobs" && newCount > 0 && (
                  <span className="rounded-full bg-lagoon px-2 py-0.5 text-[11px] font-semibold text-[var(--lagoon-ink)] tabular">{newCount}</span>
                )}
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto flex flex-col gap-1 border-t border-stroke pt-3">
          <ThemeToggle />
          <form action="/auth/signout" method="post">
            <button className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-sm text-muted hover:text-ink">
              <LogOut size={18} /> Sign out
            </button>
          </form>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {/* Mobile top bar */}
        <header className="mb-4 flex items-center justify-between px-1 md:hidden">
          <Link href="/" className="flex items-center gap-2.5">
            <img src="/icon.svg" alt="" width={30} height={30} className="rounded-lg" />
            <span className="font-display text-lg font-semibold">Job Finder</span>
          </Link>
          <ThemeToggle compact />
        </header>
        <main>{children}</main>
      </div>

      {/* Mobile dock */}
      <nav aria-label="Main" className="glass-strong fixed inset-x-3 bottom-3 z-40 flex justify-around rounded-[26px] px-2 py-2 md:hidden"
        style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }}>
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = isActive(path, href);
          return (
            <Link key={href} href={href} aria-current={active ? "page" : undefined}
              className={cn("relative flex flex-col items-center gap-1 rounded-2xl px-3 py-1.5 text-[11px]", active ? "text-ink" : "text-faint")}>
              <Icon size={20} className={active ? "text-lagoon" : undefined} />
              {label}
              {href === "/jobs" && newCount > 0 && <span className="absolute right-2 top-1 h-2 w-2 rounded-full bg-lagoon" />}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
