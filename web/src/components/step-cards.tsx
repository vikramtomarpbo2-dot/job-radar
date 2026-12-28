import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/format";
import { CountUp } from "./count-up";
import { Tilt, TiltLink } from "./tilt";
import type { Tone } from "./ui";

export type Step = { icon: React.ReactNode; label: string; tone: Tone; value?: number; href?: string; hint?: string };

const ICON_TINT: Record<Tone, string> = {
  violet: "text-[var(--tint)] border-[rgba(167,139,250,0.35)] bg-[rgba(139,92,246,0.18)]",
  orange: "text-[var(--tint-indigo)] border-[rgba(129,140,248,0.35)] bg-[rgba(99,102,241,0.18)]",
  pink: "text-[var(--tint-pink)] border-[rgba(244,114,182,0.35)] bg-[rgba(244,114,182,0.16)]",
  mint: "text-[var(--tint-mint)] border-[rgba(52,211,153,0.35)] bg-[rgba(52,211,153,0.14)]",
  sky: "text-[var(--tint-sky)] border-[rgba(56,189,248,0.35)] bg-[rgba(56,189,248,0.14)]",
  yellow: "text-ink border-[var(--stroke-strong)] bg-[var(--glass-strong)]",
  dark: "text-ink border-[var(--stroke)] bg-[var(--glass)]",
};

/** Stat tiles: a tinted card with an icon, a big counting number and a label; tilts in 3D under the pointer. */
export function StepCards({ steps }: { steps: Step[] }) {
  return (
    <ol className={cn("grid grid-cols-2 gap-3 max-sm:[&>li:last-child:nth-child(odd)]:col-span-2", steps.length >= 5 ? "sm:grid-cols-3 lg:grid-cols-5" : "sm:grid-cols-4")}>
      {steps.map((s, i) => {
        const inner = (
          <>
            <span className="flex items-start justify-between gap-2">
              <span className={cn("grid h-9 w-9 place-items-center rounded-[11px] border", ICON_TINT[s.tone])}>{s.icon}</span>
              {s.href ? <ArrowUpRight size={16} className="text-faint transition-colors group-hover:text-ink" />
                : <span className="text-xs font-medium tabular text-faint">{String(i + 1).padStart(2, "0")}</span>}
            </span>
            <span className="tilt-pop">
              {s.value !== undefined && <span className="block font-display text-[30px] leading-none"><CountUp value={s.value} delay={200 + i * 100} /></span>}
              <span className="mt-1 block text-[13px] font-medium text-muted">{s.label}</span>
              {s.hint && <span className="block text-xs text-faint">{s.hint}</span>}
            </span>
          </>
        );
        const cls = cn("tile group flex h-full min-h-[124px] flex-col justify-between rounded-[18px] p-4", `tile-${s.tone}`);
        return (
          <li key={s.label} className="reveal min-w-0" style={{ "--d": 3 + i } as React.CSSProperties}>
            {s.href ? <TiltLink href={s.href} className={cn(cls, "hover:border-[rgba(167,139,250,0.35)]")}>{inner}</TiltLink> : <Tilt className={cls}>{inner}</Tilt>}
          </li>
        );
      })}
    </ol>
  );
}
