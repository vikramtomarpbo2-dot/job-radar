"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useSyncExternalStore } from "react";
import { LayoutDashboard, BriefcaseBusiness, SquareKanban, UserRound, SlidersHorizontal, Sun, Moon, LogOut } from "lucide-react";
import { cn } from "@/lib/format";

const NAV = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/jobs", label: "Jobs", icon: BriefcaseBusiness },
  { href: "/tracker", label: "Tracker", icon: SquareKanban },
  { href: "/profile", label: "Profile", icon: UserRound },
  { href: "/settings", label: "Settings", icon: SlidersHorizontal },
];

const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path.startsWith(href));

const subscribeTheme = (cb: () => void) => {
  window.addEventListener("jf-theme", cb);
  return () => window.removeEventListener("jf-theme", cb);
};
const readTheme = () => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");

export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, () => "light");
  function toggle() {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("jf-theme", next); } catch {}
    window.dispatchEvent(new Event("jf-theme"));
  }
  const Icon = theme === "dark" ? Sun : Moon;
  return (
    <button onClick={toggle} aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      className="inline-flex h-10 w-10 items-center justify-center rounded-full text-muted transition-colors hover:bg-[var(--glass-strong)] hover:text-ink">
      <Icon size={18} />
    </button>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <Link href="/" className={cn("flex items-center gap-2.5", className)}>
      <img src="/icon.svg" alt="" width={34} height={34} className="rounded-[11px]" />
      <span className="text-[19px] font-light tracking-tight">Job Finder</span>
    </Link>
  );
}

export function Shell({ children, newCount }: { children: React.ReactNode; newCount: number }) {
  const path = usePathname();
  return (
    <div className="mx-auto min-h-dvh max-w-[1320px] px-4 pb-28 md:px-8 md:pb-12">
      <header className="flex items-center justify-between py-5 md:py-7">
        <Logo />
        <nav aria-label="Main" className="hidden items-center md:flex">
          {NAV.map(({ href, label }, i) => {
            const active = isActive(path, href);
            return (
              <Fragment key={href}>
                {i > 0 && <span aria-hidden="true" className="mx-3 h-1 w-1 rounded-full bg-[var(--muted)] opacity-60" />}
                <Link href={href} aria-current={active ? "page" : undefined}
                  className={cn("relative rounded-full px-3 py-1.5 text-sm transition-colors",
                    active ? "glass-strong text-ink" : "text-muted hover:text-ink")}>
                  {label}
                  {href === "/jobs" && newCount > 0 && (
                    <span className="ml-1.5 rounded-full bg-[var(--glow)] px-1.5 py-px text-[10px] font-semibold tabular text-[#2a1a08]">{newCount}</span>
                  )}
                </Link>
              </Fragment>
            );
          })}
        </nav>
        <div className="flex items-center gap-1">
          <ThemeToggle />
          <form action="/auth/signout" method="post" className="hidden md:block">
            <button aria-label="Sign out" title="Sign out"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full text-muted transition-colors hover:bg-[var(--glass-strong)] hover:text-ink">
              <LogOut size={18} />
            </button>
          </form>
        </div>
      </header>

      <main>{children}</main>

      {/* Mobile dock */}
      <nav aria-label="Main" className="glass-strong fixed inset-x-3 bottom-3 z-40 flex justify-around rounded-[24px] px-2 py-2 md:hidden"
        style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }}>
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = isActive(path, href);
          return (
            <Link key={href} href={href} aria-current={active ? "page" : undefined}
              className={cn("relative flex flex-col items-center gap-1 rounded-2xl px-2.5 py-1.5 text-[11px]", active ? "text-ink" : "text-faint")}>
              <Icon size={20} className={active ? "text-lagoon" : undefined} />
              {label}
              {href === "/jobs" && newCount > 0 && <span className="absolute right-1.5 top-1 h-2 w-2 rounded-full bg-[var(--glow)]" />}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
