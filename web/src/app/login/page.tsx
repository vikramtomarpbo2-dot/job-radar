import type { Metadata } from "next";
import { Radar, Sparkles, Send, SquareKanban } from "lucide-react";
import { Mascot } from "@/components/mascot";
import LoginForm from "./login-form";
import { ThemeToggle } from "@/components/shell";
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
    <main className="relative mx-auto flex min-h-dvh max-w-[1200px] flex-col px-5 md:px-8">
      <header className="flex items-center justify-between py-6 md:py-7">
        <span className="flex items-center gap-2.5">
          <img src="/icon-192.png" alt="" width={42} height={42} className="rounded-[14px]" />
          <span className="font-display text-[19px] leading-tight">{APP_NAME}</span>
        </span>
        <ThemeToggle />
      </header>

      <div className="grid flex-1 items-center gap-10 pb-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]">
        <div className="max-w-[560px]">
          <p className="reveal inline-flex items-center gap-2.5 rounded-full bg-[var(--glass)] px-3.5 py-1.5 text-sm font-medium" style={{ "--d": 1 } as React.CSSProperties}>
            <span className="live-dot" /> Scanning Oman, the Gulf and India every hour
          </p>
          <h1 className="reveal font-display mt-5 text-[2.9rem] leading-[0.98] md:text-[4.2rem]" style={{ "--d": 2 } as React.CSSProperties}>
            Rest easy. <span className="text-pop">Your next job is on its way.</span>
          </h1>
          <p className="reveal mt-5 max-w-md text-[17px] leading-relaxed text-muted" style={{ "--d": 3 } as React.CSSProperties}>
            Seeker&apos;s Rest finds fresh roles every hour, scores them against your CV, and gets an apply kit ready for each one.
          </p>
          <div className="reveal mt-8" style={{ "--d": 4 } as React.CSSProperties}>
            <LoginForm initialError={error} />
          </div>
        </div>

        <div className="order-first flex flex-col items-center lg:order-none">
          <p className="pop-in mb-2 max-w-[280px] rounded-[22px] rounded-bl-md bg-[var(--surface)] px-4 py-2.5 text-center text-[15px] font-bold shadow-[var(--shadow)]">
            Hi, I&apos;m Sky! Sign in and let&apos;s find your next job together.
          </p>
          <Mascot size={260} mood="happy" welcome className="h-auto w-[170px] lg:w-[280px]" />
        </div>
      </div>

      <div className="relative z-10 hidden pb-10 md:block">
        <StepCards steps={STEPS} />
      </div>
    </main>
  );
}
