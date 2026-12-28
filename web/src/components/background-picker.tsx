"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, Palette } from "lucide-react";
import { BACKGROUNDS, BG_COOKIE, BG_COOKIE_AGE, backgroundOf, chromeOf, type Background } from "@/lib/background";
import { cn } from "@/lib/format";

const CHANGED = "sr-background";
const subscribe = (cb: () => void) => { window.addEventListener(CHANGED, cb); return () => window.removeEventListener(CHANGED, cb); };
const current = () => backgroundOf(document.documentElement.dataset.bg);

/** Changes the background at once and keeps the choice on this device. */
function pick(bg: Background) {
  const root = document.documentElement;
  root.toggleAttribute("data-switching", true);
  root.dataset.bg = bg;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", chromeOf(bg));
  document.cookie = `${BG_COOKIE}=${bg}; path=/; max-age=${BG_COOKIE_AGE}; samesite=lax${window.location.protocol === "https:" ? "; secure" : ""}`;
  window.dispatchEvent(new Event(CHANGED));
  requestAnimationFrame(() => requestAnimationFrame(() => root.removeAttribute("data-switching")));
}

/** Black, White and Transparent, each with a small picture of itself. */
export function BackgroundChoices({ className }: { className?: string }) {
  const now = useSyncExternalStore(subscribe, current, () => null);
  return (
    <div role="group" aria-label="Background" className={cn("grid grid-cols-3 gap-2", className)}>
      {BACKGROUNDS.map((b) => {
        const on = b.id === now;
        return (
          <button key={b.id} type="button" aria-pressed={on} onClick={() => pick(b.id)}
            className={cn("relative flex flex-col rounded-[16px] border p-1.5 text-left transition-[border-color,background-color,transform] duration-150 active:scale-[0.97]",
              on ? "border-[var(--lagoon)] bg-[var(--glass-strong)]" : "border-[var(--stroke)] bg-[var(--glass)] hover:border-[var(--stroke-strong)]")}>
            <span aria-hidden="true" data-look={b.id} className="bg-sample block h-14 rounded-[11px]"><span /></span>
            {on && <span className="absolute right-2.5 top-2.5 grid h-5 w-5 place-items-center rounded-full bg-[var(--lagoon)] text-white"><Check size={12} strokeWidth={3} /></span>}
            <span className="mt-2 block px-1 text-[13px] font-semibold leading-tight">{b.name}</span>
            <span className="mt-0.5 block px-1 pb-1 text-[11px] leading-snug text-muted">{b.hint}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Round button in the page header that opens the choices. */
export function BackgroundButton() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen((o) => !o)} aria-label="Change background" title="Change background" aria-expanded={open} aria-haspopup="dialog"
        className={cn("grid h-10 w-10 place-items-center rounded-full border text-ink transition-[background-color,border-color,transform] duration-150 active:scale-95",
          open ? "border-[var(--stroke-strong)] bg-[var(--glass-strong)]" : "border-[var(--stroke)] bg-[var(--glass)] hover:border-[var(--stroke-strong)]")}>
        <Palette size={18} />
      </button>
      {open && (
        <div role="dialog" aria-label="Background" className="sheet pop-in fixed inset-x-3 top-[68px] z-50 rounded-[22px] p-4 sm:absolute sm:inset-x-auto sm:right-0 sm:top-13 sm:w-[380px]">
          <p className="mb-3 font-display text-[18px] leading-none">Background</p>
          <BackgroundChoices />
        </div>
      )}
    </div>
  );
}
