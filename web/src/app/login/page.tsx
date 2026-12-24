import type { Metadata } from "next";
import { Radar, Sparkles, Send, SquareKanban } from "lucide-react";
import LoginForm from "./login-form";
import { Playground } from "./playground";
import { RotatingWord } from "./rotating-word";
import { ThemeToggle } from "@/components/shell";
import { ThemeRow } from "@/components/theme-picker";
import { StepCards, type Step } from "@/components/step-cards";
import { APP_NAME } from "@/lib/brand";

export const metadata: Metadata = { title: "Sign in" };

const STEPS: Step[] = [
  { icon: <Radar size={18} />, tone: "violet", label: "Scan", hint: "Every hour, Gulf + India" },
  { icon: <Sparkles size={18} />, tone: "yellow", label: "Score", hint: "AI vs. your CV" },
  { icon: <Send size={18} />, tone: "mint", label: "Apply", hint: "Kit ready for each role" },
  { icon: <SquareKanban size={18} />, tone: "pink", label: "Track", hint: "Pipeline + follow-ups" },
];

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <div className="relative min-h-dvh overflow-hidden">
      {/* zero-gravity job cards: drag them, throw them, tap to pop */}
      <Playground />

      <main className="pointer-events-none relative z-10 mx-auto flex min-h-dvh max-w-[1240px] flex-col px-5 md:px-8">
        <header className="pointer-events-auto flex items-center justify-between py-6 md:py-7">
          <span className="flex items-center gap-2.5" data-keepout>
            <img src="/icon-192.png" alt="" width={42} height={42} className="rounded-[14px] shadow-[var(--glow-shadow)]" />
            <span className="font-display text-[20px] leading-tight">{APP_NAME}</span>
          </span>
          <span data-keepout><ThemeToggle /></span>
        </header>

        <div className="grid flex-1 items-center gap-10 pb-10 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.85fr)]">
          <div className="pointer-events-auto max-w-[600px]" data-keepout>
            <p className="reveal chip-surface inline-flex items-center gap-2.5 rounded-full px-3.5 py-1.5 text-sm font-semibold backdrop-blur-md" style={{ "--d": 1 } as React.CSSProperties}>
              <span className="live-dot" /> Scanning Oman, the Gulf and India every hour
            </p>
            <h1 className="reveal display-xl font-display mt-5 text-[3rem] leading-[0.95] md:text-[4.8rem]" style={{ "--d": 2 } as React.CSSProperties}>
              Rest easy.<br />Your next <RotatingWord words={["job", "offer", "big move", "raise", "career"]} /><br />is on its way.
            </h1>
            <p className="reveal mt-5 max-w-md text-[17px] leading-relaxed text-muted" style={{ "--d": 3 } as React.CSSProperties}>
              Sky, your AI agent, finds fresh roles every hour, scores them against your CV and gets an apply kit ready for each one.
            </p>
            <div className="reveal mt-7 max-w-[420px]" style={{ "--d": 4 } as React.CSSProperties}>
              <p className="mb-2 text-xs font-extrabold uppercase tracking-[0.14em] text-faint">Pick your vibe</p>
              <ThemeRow compact />
            </div>
          </div>

          <div className="pointer-events-auto flex justify-center lg:justify-end">
            <LoginForm initialError={error} />
          </div>
        </div>

        <div className="pointer-events-auto relative z-10 hidden pb-10 md:block" data-keepout>
          <StepCards steps={STEPS} />
        </div>
        <p className="pointer-events-none pb-6 text-center text-xs text-faint md:hidden">Tip: drag, throw or tap the floating cards.</p>
      </main>
    </div>
  );
}
