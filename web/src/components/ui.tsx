import type { ReactNode, CSSProperties } from "react";
import { cn, scoreTone } from "@/lib/format";

export type Tone = "violet" | "pink" | "orange" | "yellow" | "sky" | "mint";

export function Panel({ className, children, strong }: { className?: string; children: ReactNode; strong?: boolean }) {
  return <section className={cn(strong ? "glass-strong" : "glass", "rounded-[26px]", className)}>{children}</section>;
}

export function PanelTitle({ children, aside, emoji }: { children: ReactNode; aside?: ReactNode; emoji?: string }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="flex items-center gap-2 font-display text-[22px] leading-tight md:text-[24px]">
        {emoji && <span aria-hidden="true" className="text-[20px]">{emoji}</span>}
        {children}
      </h2>
      {aside}
    </div>
  );
}

/** Page title row: candy emoji badge, big display title, one-line subtitle. */
export function PageHeader({ emoji, tone = "violet", title, sub, aside }: {
  emoji: string; tone?: Tone; title: ReactNode; sub?: ReactNode; aside?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 px-1 pt-1">
      <div className="flex min-w-0 items-center gap-4">
        <span aria-hidden="true" className={cn("tile reveal grid h-14 w-14 shrink-0 -rotate-6 place-items-center rounded-[18px] text-[28px] md:h-16 md:w-16 md:text-[32px]", `tile-${tone}`)}>
          {emoji}
        </span>
        <div className="min-w-0">
          <h1 className="reveal font-display text-[2.4rem] leading-[0.95] md:text-[3.2rem]" style={{ "--d": 1 } as CSSProperties}>{title}</h1>
          {sub && <p className="reveal mt-1.5 max-w-2xl text-[15px] text-muted" style={{ "--d": 2 } as CSSProperties}>{sub}</p>}
        </div>
      </div>
      {aside}
    </header>
  );
}

export function ScoreOrb({ score, size = 56, label }: { score: number | null; size?: number; label?: boolean }) {
  const style = { "--p": score ?? 0, "--tone": scoreTone(score), width: size, height: size } as CSSProperties;
  const big = size >= 80;
  return (
    <div className={cn("orb shrink-0", big && "orb-lg")} style={style} role="img" aria-label={score == null ? "Not scored" : `${score}% match`}>
      <span className="flex flex-col items-center">
        <span className={cn("tabular leading-none", big ? "font-display" : "font-bold")} style={{ fontSize: big ? size * 0.34 : size * 0.3, color: scoreTone(score) }}>
          {score ?? "–"}
        </span>
        {label && size >= 96 && <span className="mt-1 text-[11px] font-semibold uppercase tracking-wider text-muted">match</span>}
      </span>
    </div>
  );
}

export function Chip({ children, tone, className }: { children: ReactNode; tone?: "lagoon" | "amber" | "rose" | "violet" | "pink" | "good"; className?: string }) {
  const color = tone ? `var(--${tone})` : undefined;
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 rounded-full border-[1.5px] px-2.5 py-1 text-xs font-medium leading-none", className)}
      style={{
        borderColor: color ? `color-mix(in srgb, ${color} 45%, transparent)` : "var(--stroke-strong)",
        background: color ? `color-mix(in srgb, ${color} 13%, var(--surface))` : "var(--glass)",
        color: color ?? "var(--muted)",
      }}
    >
      {children}
    </span>
  );
}

/** Big CTA: sunny pill with an ink icon tile that wiggles on hover. */
export function PillButtonInner({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <>
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-[var(--c-ink)] text-white transition-transform duration-300 group-hover:-rotate-12">{icon}</span>
      <span className="pr-3">{children}</span>
    </>
  );
}

const pressBase = "border-2 shadow-[3px_3px_0_var(--edge-shadow)] transition-[transform,box-shadow,background-color,filter] duration-200 ease-[cubic-bezier(.34,1.56,.64,1)] hover:-translate-x-px hover:-translate-y-px hover:shadow-[4px_4px_0_var(--edge-shadow)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-[1px_1px_0_var(--edge-shadow)]";
const press = cn(pressBase, "border-[var(--edge)]");

export const btn = {
  pill: cn("group inline-flex items-center gap-3 rounded-[18px] bg-[var(--c-yellow)] p-1.5 text-[15px] font-bold text-[var(--c-ink)] disabled:opacity-60", pressBase, "border-[var(--c-ink)]"),
  base: "inline-flex items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold disabled:opacity-50 disabled:pointer-events-none",
  primary: cn("bg-lagoon text-[var(--lagoon-ink)] hover:brightness-105", press),
  ghost: cn("bg-surface text-ink hover:bg-[var(--glass-hover)]", press),
  quiet: "text-muted hover:text-ink transition-colors",
};

export function Empty({ title, children, emoji = "🛸" }: { title: string; children?: ReactNode; emoji?: string }) {
  return (
    <div className="glass rounded-[26px] px-6 py-12 text-center">
      <span aria-hidden="true" className="float-slow inline-block text-[44px]">{emoji}</span>
      <p className="mt-2 font-display text-2xl">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-md text-sm text-muted">{children}</div>}
    </div>
  );
}
