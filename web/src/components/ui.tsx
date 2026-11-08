import type { ReactNode, CSSProperties } from "react";
import { cn, scoreTone } from "@/lib/format";

export function Panel({ className, children, strong }: { className?: string; children: ReactNode; strong?: boolean }) {
  return <section className={cn(strong ? "glass-strong" : "glass", "rounded-[28px]", className)}>{children}</section>;
}

export function PanelTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="font-display text-[26px] leading-tight">{children}</h2>
      {aside}
    </div>
  );
}

export function ScoreOrb({ score, size = 56, label }: { score: number | null; size?: number; label?: boolean }) {
  const style = { "--p": score ?? 0, "--tone": scoreTone(score), width: size, height: size } as CSSProperties;
  return (
    <div className="orb shrink-0" style={style} role="img" aria-label={score == null ? "Not scored" : `${score}% match`}>
      <span className="flex flex-col items-center">
        <span className={cn("tabular leading-none", size >= 80 ? "font-display" : "font-semibold")} style={{ fontSize: size >= 80 ? size * 0.36 : size * 0.3, color: scoreTone(score) }}>
          {score ?? "–"}
        </span>
        {label && size >= 96 && <span className="mt-1 text-[11px] text-muted">match</span>}
      </span>
    </div>
  );
}

export function Chip({ children, tone, className }: { children: ReactNode; tone?: "lagoon" | "amber" | "rose" | "violet"; className?: string }) {
  const color = tone ? `var(--${tone})` : undefined;
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs leading-none", className)}
      style={{
        borderColor: color ? `color-mix(in srgb, ${color} 40%, transparent)` : "var(--stroke)",
        background: color ? `color-mix(in srgb, ${color} 12%, transparent)` : "var(--glass)",
        color: color ?? "var(--muted)",
      }}
    >
      {children}
    </span>
  );
}

/** Reference-style CTA: milk-white pill with a dark icon tile. */
export function PillButtonInner({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <>
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[11px] bg-[#27302b] text-[#fbfaf5] transition-transform group-hover:rotate-[-8deg]">{icon}</span>
      <span className="pr-3">{children}</span>
    </>
  );
}

export const btn = {
  pill: "group inline-flex items-center gap-3 rounded-[16px] bg-[#fbfaf5] p-1.5 text-[15px] font-medium text-[#16201c] shadow-[0_12px_30px_-14px_rgba(30,42,36,0.55)] transition-transform hover:-translate-y-0.5 disabled:opacity-60",
  base: "inline-flex items-center justify-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none",
  primary: "bg-lagoon text-[var(--lagoon-ink)] hover:brightness-110",
  ghost: "glass-flat hover-lift text-ink",
  quiet: "text-muted hover:text-ink",
};

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="glass-flat rounded-3xl px-6 py-12 text-center">
      <p className="font-display text-2xl">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-md text-sm text-muted">{children}</div>}
    </div>
  );
}
