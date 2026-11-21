import Link from "next/link";
import { cn } from "@/lib/format";
import { CountUp } from "./count-up";
import type { Tone } from "./ui";

export type Step = { emoji: string; label: string; tone: Tone; value?: number; href?: string; hint?: string };

const TILT = ["-1.5deg", "1deg", "-0.5deg", "1.5deg", "-1deg", "0.5deg"];

/** Candy-coloured sticker tiles, slightly tilted; straighten and bounce on hover. */
export function StepCards({ steps }: { steps: Step[] }) {
  return (
    <ol className={cn("grid grid-cols-2 gap-3 sm:gap-4 max-sm:[&>li:last-child:nth-child(odd)]:col-span-2", steps.length >= 5 ? "sm:grid-cols-3 lg:grid-cols-5" : "sm:grid-cols-4")}>
      {steps.map((s, i) => {
        const inner = (
          <span className={cn("tile sticker wiggle-hover flex h-full min-h-[112px] flex-col justify-between rounded-[22px] p-4", `tile-${s.tone}`)}
            style={{ "--r": TILT[i % TILT.length] } as React.CSSProperties}>
            <span className="flex items-start justify-between gap-2">
              <span aria-hidden="true" className="wiggle-target text-[26px] leading-none">{s.emoji}</span>
              {s.value === undefined && <span className="rounded-full border-[1.5px] border-[var(--c-ink)] bg-white/70 px-2 py-0.5 text-[11px] font-bold tabular">{String(i + 1).padStart(2, "0")}</span>}
            </span>
            <span>
              {s.value !== undefined && <span className="block font-display text-[34px] leading-none"><CountUp value={s.value} delay={200 + i * 100} /></span>}
              <span className="mt-1 block text-[13px] font-bold">{s.label}</span>
              {s.hint && <span className="muted-ink block text-xs">{s.hint}</span>}
            </span>
          </span>
        );
        return (
          <li key={s.label} className="reveal min-w-0" style={{ "--d": 3 + i } as React.CSSProperties}>
            {s.href ? <Link href={s.href} className="block h-full rounded-[22px]">{inner}</Link> : inner}
          </li>
        );
      })}
    </ol>
  );
}
