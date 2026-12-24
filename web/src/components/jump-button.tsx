"use client";
import { ArrowRight, Check, LoaderCircle } from "lucide-react";
import { cn } from "@/lib/format";

export type JumpPhase = "idle" | "busy" | "ok" | "err";

/** The sign-in button: squashes and jumps when pressed, spins while it works, bursts green on success, shakes on error. */
export function JumpButton({ phase, label, busyLabel, okLabel, disabled, className }: {
  phase: JumpPhase; label: string; busyLabel: string; okLabel: string; disabled?: boolean; className?: string;
}) {
  const ok = phase === "ok";
  return (
    <span className={cn("relative block", className)}>
      {ok && <>
        <span className="pointer-events-none absolute inset-0 rounded-full border-2 border-[var(--good)] [animation:burst_700ms_ease-out_both]" />
        <span className="pointer-events-none absolute inset-0 rounded-full border border-[var(--good)] [animation:burst_900ms_120ms_ease-out_both]" />
      </>}
      <button type="submit" disabled={disabled || phase === "busy" || ok} aria-live="polite"
        className={cn("group relative flex h-[54px] w-full items-center justify-center gap-2.5 overflow-hidden rounded-full text-[15px] font-semibold text-white transition-[filter,box-shadow,background] duration-300 disabled:cursor-default",
          ok ? "bg-[linear-gradient(135deg,#34d399,#059669)] shadow-[0_12px_40px_-10px_rgba(16,185,129,0.8)]" : "btn-grad btn-shine hover:brightness-110 hover:shadow-[0_14px_44px_-8px_rgba(124,58,237,0.9)]",
          phase === "busy" && "jumping", phase === "err" && "shaking")}>
        {phase === "busy" ? <><LoaderCircle size={18} className="animate-spin" />{busyLabel}</>
          : ok ? <><span className="grid h-7 w-7 place-items-center rounded-full bg-white/20 [animation:pop-chip_420ms_cubic-bezier(.34,1.56,.64,1)]"><Check size={16} strokeWidth={3} /></span>{okLabel}</>
          : <>{label}<span className="grid h-7 w-7 place-items-center rounded-full bg-white/15 transition-transform duration-300 group-hover:translate-x-1"><ArrowRight size={16} /></span></>}
      </button>
    </span>
  );
}
