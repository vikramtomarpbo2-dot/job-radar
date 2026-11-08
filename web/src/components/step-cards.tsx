"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { cn } from "@/lib/format";
import { CountUp } from "./count-up";

export type Step = { icon: React.ReactNode; label: string; value?: number; href?: string };

/** Frosted step tiles with a numbered track underneath; the active step's line glows in turn. */
export function StepCards({ steps, cycle = true }: { steps: Step[]; cycle?: boolean }) {
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (!cycle || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setActive((a) => (a + 1) % steps.length), 2600);
    return () => clearInterval(t);
  }, [cycle, steps.length]);

  return (
    <ol className="grid grid-cols-2 gap-3 sm:flex sm:gap-3">
      {steps.map((s, i) => {
        const inner = (
          <>
            <span className={cn("glass hover-lift flex h-[104px] flex-col justify-between rounded-[18px] p-3.5 sm:w-[124px]",
              active === i && "border-[var(--stroke-strong)] bg-[var(--glass-strong)]")}>
              <span className="text-ink/80">{s.icon}</span>
              <span>
                {s.value !== undefined && <span className="block font-display text-[30px] leading-none"><CountUp value={s.value} delay={300 + i * 120} /></span>}
                <span className="text-[13px] text-muted">{s.label}</span>
              </span>
            </span>
            <span className="mt-3 block h-[2px] overflow-hidden rounded-full bg-[var(--track)]">
              <span className={cn("block h-full transition-all duration-700", active === i ? "progress-line w-full" : "w-[14%] bg-[var(--muted)] opacity-50")} />
            </span>
            <span className="mt-2 block text-xs tabular text-muted">{String(i + 1).padStart(2, "0")}</span>
          </>
        );
        return (
          <li key={s.label} className="reveal min-w-0" style={{ "--d": 5 + i } as React.CSSProperties}>
            {s.href ? <Link href={s.href} className="block">{inner}</Link> : inner}
          </li>
        );
      })}
    </ol>
  );
}
