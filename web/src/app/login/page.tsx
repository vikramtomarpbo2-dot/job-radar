import type { Metadata } from "next";
import { Radar, Sparkles, Send, SquareKanban } from "lucide-react";
import LoginForm from "./login-form";
import { StationScene, type StationCard } from "@/components/station-scene";
import { ThemeToggle } from "@/components/shell";
import { StepCards } from "@/components/step-cards";

export const metadata: Metadata = { title: "Sign in" };

const SAMPLE: StationCard[] = [
  { title: "Continuous Improvement Engineer", city: "Muscat, Oman", score: 91 },
  { title: "Operational Excellence Lead", city: "Dubai, UAE", score: 84 },
  { title: "Lean Six Sigma Analyst", city: "Gurugram, India", score: 78 },
  { title: "Process Engineer", city: "Sohar, Oman", score: 72 },
];

const STEPS = [
  { icon: <Radar size={18} />, label: "Scan" },
  { icon: <Sparkles size={18} />, label: "Score" },
  { icon: <Send size={18} />, label: "Apply" },
  { icon: <SquareKanban size={18} />, label: "Track" },
];

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="relative mx-auto flex min-h-dvh max-w-[1320px] flex-col px-5 md:px-8">
      <header className="flex items-center justify-between py-6 md:py-7">
        <span className="flex items-center gap-2.5">
          <img src="/icon.svg" alt="" width={34} height={34} className="rounded-[11px]" />
          <span className="text-[19px] font-light tracking-tight">Job Finder</span>
        </span>
        <ThemeToggle />
      </header>

      <div className="relative grid flex-1 items-center gap-6 pb-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <StationScene cards={SAMPLE}
          className="scene-fade pointer-events-none order-first -mx-5 h-[38vh] min-h-[260px] lg:absolute lg:inset-y-0 lg:left-[33%] lg:right-[calc(50%-50vw)] lg:order-none lg:mx-0 lg:h-auto" />

        <div className="relative z-10 max-w-[560px]">
          <p className="reveal flex items-center gap-2.5 text-sm text-muted" style={{ "--d": 1 } as React.CSSProperties}>
            <span className="live-dot" /> Scanning Oman, the Gulf and India every morning
          </p>
          <h1 className="reveal hero-text font-display mt-5 text-[3.4rem] leading-[0.98] md:text-[5.2rem]" style={{ "--d": 2 } as React.CSSProperties}>
            Every new opening, <span className="serif-italic">ranked for you</span>
          </h1>
          <p className="reveal mt-5 max-w-md text-[17px] font-light leading-relaxed text-muted" style={{ "--d": 3 } as React.CSSProperties}>
            Fresh roles scored by AI against your CV, with an apply kit ready for each one.
          </p>
          <div className="reveal mt-8" style={{ "--d": 4 } as React.CSSProperties}>
            <LoginForm initialError={error} />
          </div>
        </div>
      </div>

      <div className="relative z-10 hidden pb-10 md:block">
        <StepCards steps={STEPS} />
      </div>
    </main>
  );
}
