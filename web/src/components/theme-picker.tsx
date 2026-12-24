"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Palette, Check } from "lucide-react";
import { cn } from "@/lib/format";
import { THEMES, THEME_KEY, normalizeTheme, type ThemeId } from "@/lib/themes";

const subscribe = (cb: () => void) => {
  window.addEventListener("jf-theme", cb);
  return () => window.removeEventListener("jf-theme", cb);
};
const read = () => normalizeTheme(document.documentElement.dataset.theme);

/** Switches the look with a circular "ink spill" reveal from the point you tapped. */
export function applyTheme(id: ThemeId, from?: { x: number; y: number }) {
  const root = document.documentElement;
  const def = THEMES.find((t) => t.id === id)!;
  const commit = () => {
    root.dataset.theme = id;
    root.dataset.mode = def.dark ? "dark" : "light";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", def.chrome);
    try { localStorage.setItem(THEME_KEY, id); } catch {}
    window.dispatchEvent(new Event("jf-theme"));
  };
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };
  if (!doc.startViewTransition || reduce) { commit(); return; }
  const x = from?.x ?? window.innerWidth / 2, y = from?.y ?? 0;
  const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const vt = doc.startViewTransition(commit);
  vt.ready.then(() => {
    root.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
      { duration: 700, easing: "cubic-bezier(.7,0,.2,1)", pseudoElement: "::view-transition-new(root)" });
  }).catch(() => {});
}

function Swatch({ c, active }: { c: [string, string, string, string]; active?: boolean }) {
  return (
    <span className={cn("relative block h-11 w-full overflow-hidden rounded-[12px] border border-black/10 transition-transform", active && "scale-[1.03]")}
      style={{ background: c[0] }}>
      <span className="absolute -left-2 -top-3 h-10 w-10 rounded-full blur-md" style={{ background: c[2], opacity: 0.85 }} />
      <span className="absolute -bottom-4 right-0 h-10 w-12 rounded-full blur-md" style={{ background: c[3], opacity: 0.8 }} />
      <span className="absolute inset-x-2 bottom-1.5 top-3 rounded-[8px] border border-white/40" style={{ background: c[1], backdropFilter: "blur(4px)" }}>
        <span className="absolute left-1.5 top-1.5 h-1.5 w-7 rounded-full" style={{ background: c[2] }} />
        <span className="absolute left-1.5 top-4 h-1 w-10 rounded-full opacity-40" style={{ background: c[3] }} />
      </span>
    </span>
  );
}

/** Inline row of the six looks (used on the sign-in screen and in Settings). */
export function ThemeRow({ className, compact }: { className?: string; compact?: boolean }) {
  const theme = useSyncExternalStore(subscribe, read, () => "glass" as ThemeId);
  return (
    <div role="radiogroup" aria-label="App look" className={cn("grid gap-2", compact ? "grid-cols-6" : "grid-cols-2 sm:grid-cols-3", className)}>
      {THEMES.map((t) => {
        const on = t.id === theme;
        return (
          <button key={t.id} role="radio" aria-checked={on} title={`${t.name}: ${t.hint}`}
            onClick={(e) => applyTheme(t.id, { x: e.clientX, y: e.clientY })}
            className={cn("theme-chip group relative rounded-[16px] p-1.5 text-left transition-[transform,box-shadow] duration-300 hover:-translate-y-0.5 active:scale-95",
              on ? "theme-chip-on" : "")}>
            <Swatch c={t.swatch} active={on} />
            {!compact && (
              <span className="mt-1.5 block px-1 pb-0.5">
                <span className="flex items-center gap-1 text-[13px] font-bold leading-tight">{t.name}{on && <Check size={13} className="text-lagoon" />}</span>
                <span className="block text-[11px] leading-snug text-muted">{t.hint}</span>
              </span>
            )}
            {compact && on && <span className="absolute -right-1 -top-1 grid h-4 w-4 place-items-center rounded-full bg-[var(--lagoon)] text-[var(--lagoon-ink)]"><Check size={10} strokeWidth={3} /></span>}
          </button>
        );
      })}
    </div>
  );
}

/** Round button that opens the look picker. Replaces the old light/dark toggle. */
export function ThemePicker({ className, btnClass, align = "right", up }: { className?: string; btnClass?: string; align?: "left" | "right"; up?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", close); window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div ref={box} className={cn("relative", className)}>
      <button onClick={() => setOpen((o) => !o)} aria-label="Change the app's look" aria-expanded={open} className={cn(btnClass, "theme-btn")}>
        <Palette size={18} className={cn("transition-transform duration-500", open && "rotate-[200deg]")} />
      </button>
      {open && (
        <div className={cn("glass-strong pop-in absolute z-[60] mt-2 w-[min(92vw,380px)] rounded-[24px] p-3", align === "right" ? "right-0" : "left-0 origin-top-left",
          up && "bottom-full mb-2 mt-0 origin-bottom-left")}>
          <p className="px-1 pb-2 font-display text-[16px]">Pick a look</p>
          <ThemeRow />
        </div>
      )}
    </div>
  );
}
