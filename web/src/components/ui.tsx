import type { ReactNode, CSSProperties } from "react";
import { Inbox } from "lucide-react";
import { cn, scoreTone } from "@/lib/format";

export type Tone = "violet" | "pink" | "orange" | "yellow" | "sky" | "mint" | "dark";

export function Panel({ className, children, strong, id }: { className?: string; children: ReactNode; strong?: boolean; id?: string }) {
  return <section id={id} className={cn(strong ? "glass-strong" : "glass", "rounded-[22px]", id && "scroll-mt-24", className)}>{children}</section>;
}

export function PanelTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="font-display text-[17px] leading-tight md:text-[18px]">{children}</h2>
      {aside}
    </div>
  );
}

/** Round icon marker (page headers, list rows). `lime` = accent-tinted. */
export function IconDot({ children, className, lime }: { children: ReactNode; className?: string; lime?: boolean }) {
  return (
    <span className={cn("grid shrink-0 place-items-center rounded-[14px] border",
      lime ? "border-[rgba(167,139,250,0.3)] bg-[linear-gradient(150deg,rgba(139,92,246,0.35),rgba(79,70,229,0.12))] text-[var(--tint-2)] shadow-[0_8px_24px_-10px_rgba(124,58,237,0.7)]"
        : "border-[var(--stroke)] bg-[var(--glass)] text-ink", className ?? "h-11 w-11")}>
      {children}
    </span>
  );
}

/** Page title row: icon, eyebrow-free title, one-line subtitle. */
export function PageHeader({ icon, title, sub, aside }: { icon: ReactNode; title: ReactNode; sub?: ReactNode; aside?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 pt-1">
      <div className="flex min-w-0 items-center gap-4">
        <IconDot lime className="reveal h-12 w-12 md:h-[52px] md:w-[52px]">{icon}</IconDot>
        <div className="min-w-0">
          <h1 className="reveal font-display text-[1.9rem] leading-[1.02] md:text-[2.4rem]" style={{ "--d": 1 } as CSSProperties}>{title}</h1>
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
        <span className={cn("tabular leading-none", big ? "font-display" : "font-semibold")} style={{ fontSize: big ? size * 0.32 : size * 0.3, color: scoreTone(score) }}>
          {score ?? "–"}
        </span>
        {label && size >= 96 && <span className="mt-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">match</span>}
      </span>
    </div>
  );
}

export function Chip({ children, tone, className }: { children: ReactNode; tone?: "lagoon" | "amber" | "rose" | "violet" | "pink" | "good"; className?: string }) {
  const color = tone ? (tone === "lagoon" ? "var(--accent-text)" : `var(--${tone})`) : undefined;
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium leading-none", className)}
      style={{
        background: color ? `color-mix(in srgb, ${color} 12%, transparent)` : "var(--glass)",
        borderColor: color ? `color-mix(in srgb, ${color} 26%, transparent)` : "var(--stroke)",
        color: color ?? "var(--muted)",
      }}
    >
      {children}
    </span>
  );
}

/** Big CTA content: a round icon and a label. */
export function PillButtonInner({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <>
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/15 text-white transition-transform duration-300 group-hover:-rotate-12">{icon}</span>
      <span className="pr-3">{children}</span>
    </>
  );
}

const press = "transition-[transform,filter,background-color,border-color,opacity] duration-150 active:scale-[0.97]";

export const btn = {
  pill: cn("btn-grad btn-shine group inline-flex items-center gap-3 rounded-full p-1.5 text-[15px] font-semibold hover:brightness-110 disabled:opacity-60", press),
  base: "inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold disabled:opacity-50 disabled:pointer-events-none",
  primary: cn("btn-grad hover:brightness-110", press),
  ghost: cn("border border-[var(--stroke-strong)] bg-[var(--btn2-bg)] text-[var(--btn2-fg)] hover:bg-[var(--glass-strong)]", press),
  soft: cn("border border-[var(--stroke)] bg-[var(--glass)] text-ink hover:bg-[var(--glass-strong)]", press),
  quiet: "text-muted hover:text-ink transition-colors",
};

export function Empty({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="glass rounded-[22px] px-6 py-12 text-center">
      <IconDot lime className="mx-auto h-14 w-14">{icon ?? <Inbox size={24} />}</IconDot>
      <p className="mt-4 font-display text-xl">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-md text-sm text-muted">{children}</div>}
    </div>
  );
}
