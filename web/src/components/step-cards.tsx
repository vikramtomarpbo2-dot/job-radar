import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/format";
import { CountUp } from "./count-up";
import type { Tone } from "./ui";

export type Step = { icon: React.ReactNode; label: string; tone: Tone; value?: number; href?: string; hint?: string };

/** Stat tiles in the reference style: lime / white / dark cards with a round icon and a big number. */
export function StepCards({ steps }: { steps: Step[] }) {
  return (
    <ol className={cn("grid grid-cols-2 gap-3 max-sm:[&>li:last-child:nth-child(odd)]:col-span-2", steps.length >= 5 ? "sm:grid-cols-3 lg:grid-cols-5" : "sm:grid-cols-4")}>
      {steps.map((s, i) => {
        const dark = s.tone === "dark";
        const inner = (
          <span className={cn("tile sticker flex h-full min-h-[128px] flex-col justify-between rounded-[24px] p-4", `tile-${s.tone}`)}>
            <span className="flex items-start justify-between gap-2">
              <span className={cn("grid h-10 w-10 place-items-center rounded-full",
                dark ? "bg-[var(--glass-strong)] text-ink" : "bg-[var(--c-ink)] text-[var(--c-yellow)]")}>{s.icon}</span>
              {s.href ? <ArrowUpRight size={18} className={dark ? "text-muted" : "opacity-60"} />
                : <span className="text-xs font-semibold tabular opacity-60">{String(i + 1).padStart(2, "0")}</span>}
            </span>
            <span>
              {s.value !== undefined && <span className="block font-display text-[32px] leading-none"><CountUp value={s.value} delay={200 + i * 100} /></span>}
              <span className="mt-1 block text-[13px] font-semibold">{s.label}</span>
              {s.hint && <span className="muted-ink block text-xs">{s.hint}</span>}
            </span>
          </span>
        );
        return (
          <li key={s.label} className="reveal min-w-0" style={{ "--d": 3 + i } as React.CSSProperties}>
            {s.href ? <Link href={s.href} className="block h-full rounded-[24px]">{inner}</Link> : inner}
          </li>
        );
      })}
    </ol>
  );
}
