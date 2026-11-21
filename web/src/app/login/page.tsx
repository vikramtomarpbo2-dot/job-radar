import type { Metadata } from "next";
import { MapPin } from "lucide-react";
import LoginForm from "./login-form";
import { ThemeToggle } from "@/components/shell";
import { StepCards, type Step } from "@/components/step-cards";
import { ScoreOrb } from "@/components/ui";

export const metadata: Metadata = { title: "Sign in" };

const SAMPLE = [
  { title: "Continuous Improvement Engineer", city: "Muscat, Oman", score: 91, r: "-4deg", pos: "left-[4%] top-[6%]" },
  { title: "Operational Excellence Lead", city: "Dubai, UAE", score: 84, r: "3deg", pos: "right-[2%] top-[30%]" },
  { title: "Lean Six Sigma Analyst", city: "Gurugram, India", score: 78, r: "-2deg", pos: "left-[10%] top-[56%]" },
];

const STEPS: Step[] = [
  { emoji: "📡", tone: "violet", label: "Scan", hint: "Every hour, Gulf + India" },
  { emoji: "🎯", tone: "yellow", label: "Score", hint: "AI vs. your CV" },
  { emoji: "✉️", tone: "sky", label: "Apply", hint: "Kit ready per role" },
  { emoji: "🗂️", tone: "mint", label: "Track", hint: "Pipeline + follow-ups" },
];

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="relative mx-auto flex min-h-dvh max-w-[1240px] flex-col px-5 md:px-8">
      <header className="flex items-center justify-between py-6 md:py-7">
        <span className="flex items-center gap-2.5">
          <img src="/icon.svg" alt="" width={38} height={38} className="rounded-[12px]" />
          <span className="font-display text-[21px] leading-none">Job Finder</span>
        </span>
        <ThemeToggle />
      </header>

      <div className="grid flex-1 items-center gap-10 pb-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="max-w-[560px]">
          <p className="reveal inline-flex items-center gap-2.5 rounded-full border-2 border-[var(--edge)] bg-surface px-3 py-1.5 text-sm font-semibold" style={{ "--d": 1 } as React.CSSProperties}>
            <span className="live-dot" /> Scanning Oman, the Gulf and India every hour
          </p>
          <h1 className="reveal font-display mt-5 text-[3.1rem] leading-[0.92] md:text-[4.6rem]" style={{ "--d": 2 } as React.CSSProperties}>
            Every new opening, <span className="text-pop">ranked for you</span> ✨
          </h1>
          <p className="reveal mt-5 max-w-md text-[17px] leading-relaxed text-muted" style={{ "--d": 3 } as React.CSSProperties}>
            Fresh roles scored by AI against your CV, with an <span className="mark font-semibold text-ink">apply kit ready</span> for each one.
          </p>
          <div className="reveal mt-8" style={{ "--d": 4 } as React.CSSProperties}>
            <LoginForm initialError={error} />
          </div>
        </div>

        <div aria-hidden="true" className="relative hidden h-[520px] lg:block">
          <span className="float-slow absolute left-[38%] top-[-2%] h-24 w-24 rounded-full border-2 border-[var(--c-ink)] bg-[var(--c-yellow)]" />
          <span className="float-slow absolute bottom-[4%] right-[10%] h-20 w-20 rotate-12 rounded-[20px] border-2 border-[var(--c-ink)] bg-[var(--c-pink)]" style={{ "--r": "12deg", animationDelay: "-2s" } as React.CSSProperties} />
          <span className="spin-slow absolute right-[22%] top-[4%] text-[44px]">✳️</span>
          <span className="float-slow absolute bottom-[18%] left-[2%] text-[46px]" style={{ animationDelay: "-3s" }}>🚀</span>
          {SAMPLE.map((c, i) => (
            <div key={c.title} className={`glass-strong sticker reveal absolute flex w-[340px] items-center gap-4 rounded-[24px] p-4 ${c.pos}`}
              style={{ "--r": c.r, "--d": 4 + i } as React.CSSProperties}>
              <ScoreOrb score={c.score} size={60} />
              <div className="min-w-0">
                <p className="font-display text-[19px] leading-tight">{c.title}</p>
                <p className="mt-1 flex items-center gap-1 text-sm text-muted"><MapPin size={13} />{c.city}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="relative z-10 hidden pb-10 md:block">
        <StepCards steps={STEPS} />
      </div>
    </main>
  );
}
