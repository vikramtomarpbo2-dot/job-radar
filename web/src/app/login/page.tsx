import type { Metadata } from "next";
import { MapPin, Radar, Sparkles, Send, SquareKanban } from "lucide-react";
import LoginForm from "./login-form";
import { ThemeToggle } from "@/components/shell";
import { StepCards, type Step } from "@/components/step-cards";
import { APP_NAME } from "@/lib/brand";

export const metadata: Metadata = { title: "Sign in" };

const SAMPLE = [
  { title: "Continuous Improvement Engineer", city: "Muscat, Oman", score: 91, tone: "tile-violet" },
  { title: "Operational Excellence Lead", city: "Dubai, UAE", score: 84, tone: "tile-yellow" },
  { title: "Lean Six Sigma Analyst", city: "Gurugram, India", score: 78, tone: "tile-dark" },
];

const STEPS: Step[] = [
  { icon: <Radar size={18} />, tone: "violet", label: "Scan", hint: "Every hour, Gulf + India" },
  { icon: <Sparkles size={18} />, tone: "yellow", label: "Score", hint: "AI vs. your CV" },
  { icon: <Send size={18} />, tone: "dark", label: "Apply", hint: "Kit ready for each role" },
  { icon: <SquareKanban size={18} />, tone: "dark", label: "Track", hint: "Pipeline + follow-ups" },
];

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="relative mx-auto flex min-h-dvh max-w-[1200px] flex-col px-5 md:px-8">
      <header className="flex items-center justify-between py-6 md:py-7">
        <span className="flex items-center gap-2.5">
          <img src="/icon.svg" alt="" width={40} height={40} className="rounded-[12px]" />
          <span className="font-display text-[17px] leading-tight">{APP_NAME}</span>
        </span>
        <ThemeToggle />
      </header>

      <div className="grid flex-1 items-center gap-10 pb-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
        <div className="max-w-[560px]">
          <p className="reveal inline-flex items-center gap-2.5 rounded-full bg-[var(--glass)] px-3.5 py-1.5 text-sm font-medium" style={{ "--d": 1 } as React.CSSProperties}>
            <span className="live-dot" /> Scanning Oman, the Gulf and India every hour
          </p>
          <h1 className="reveal font-display mt-5 text-[2.9rem] leading-[0.98] md:text-[4.2rem]" style={{ "--d": 2 } as React.CSSProperties}>
            Every new opening, <span className="text-pop">ranked for you.</span>
          </h1>
          <p className="reveal mt-5 max-w-md text-[17px] leading-relaxed text-muted" style={{ "--d": 3 } as React.CSSProperties}>
            Fresh roles scored by AI against your CV, with an apply kit ready for each one.
          </p>
          <div className="reveal mt-8" style={{ "--d": 4 } as React.CSSProperties}>
            <LoginForm initialError={error} />
          </div>
        </div>

        <div aria-hidden="true" className="relative hidden lg:block">
          <div className="absolute -inset-10 rounded-full bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--c-yellow)_14%,transparent),transparent)]" />
          <div className="relative space-y-3">
            {SAMPLE.map((c, i) => (
              <div key={c.title} className={`tile ${c.tone} reveal flex items-center gap-4 rounded-[28px] p-5`}
                style={{ "--d": 4 + i, marginLeft: `${[0, 48, 16][i]}px` } as React.CSSProperties}>
                <span className={`grid h-14 w-14 shrink-0 place-items-center rounded-full font-display text-xl ${c.tone === "tile-dark" ? "bg-[var(--glass-strong)] text-lagoon" : "bg-[var(--c-ink)] text-[var(--c-yellow)]"}`}>
                  {c.score}
                </span>
                <div className="min-w-0">
                  <p className="font-display text-[18px] leading-tight">{c.title}</p>
                  <p className="muted-ink mt-1 flex items-center gap-1 text-sm"><MapPin size={13} />{c.city}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="relative z-10 hidden pb-10 md:block">
        <StepCards steps={STEPS} />
      </div>
    </main>
  );
}
