import type { Metadata } from "next";
import { Radar, Sparkles, Send, SquareKanban } from "lucide-react";
import LoginForm from "./login-form";
import { LogoMark } from "@/components/logo-mark";
import { APP_NAME } from "@/lib/brand";
import { welcome } from "@/lib/greetings";

export const metadata: Metadata = { title: "Sign in" };

const FEATURES = [
  { icon: Radar, label: "Scan", hint: "Fresh roles every hour" },
  { icon: Sparkles, label: "Score", hint: "AI vs. your CV" },
  { icon: Send, label: "Apply", hint: "Kits and auto-apply" },
  { icon: SquareKanban, label: "Track", hint: "Pipeline and follow-ups" },
];

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const error = typeof q.error === "string" ? q.error : undefined;
  const fromGoogle = Boolean(q.amplifygen3_resume || q.amplifygen3_code); // src/proxy.ts sends Google's answer here
  // eslint-disable-next-line react-hooks/purity -- a fresh greeting on every visit
  const w = welcome(Math.floor(Math.random() * 1000));
  return (
    <main className="relative flex min-h-dvh flex-col overflow-hidden px-5">
      <header className="flex items-center gap-2.5 py-5 md:px-4">
        <LogoMark className="rounded-[9px] shadow-[0_8px_24px_-10px_rgba(124,58,237,0.8)]" />
        <span className="font-display text-[17px] leading-none">{APP_NAME}</span>
      </header>

      <div className="mx-auto grid w-full max-w-[1120px] flex-1 content-center items-center gap-7 pb-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:gap-14 lg:pb-16">
        <div>
          <p className="reveal eyebrow !text-lagoon" style={{ "--d": 1 } as React.CSSProperties}>{w.hello}</p>
          <h1 className="reveal font-display mt-3 text-balance text-[2.3rem] leading-[1] sm:text-[3rem] lg:text-[4.1rem]" style={{ "--d": 2 } as React.CSSProperties}>
            Rest easy. <span className="text-pop">Your next job is on its way.</span>
          </h1>
          <p className="reveal mt-4 max-w-md text-[15px] leading-relaxed text-muted lg:mt-5 lg:text-[17px]" style={{ "--d": 3 } as React.CSSProperties}>
            {w.subtitle}
          </p>
          <ul className="reveal mt-8 hidden max-w-lg grid-cols-2 gap-3 lg:grid" style={{ "--d": 4 } as React.CSSProperties}>
            {FEATURES.map(({ icon: Icon, label, hint }) => (
              <li key={label} className="glass flex items-center gap-3 rounded-[16px] p-3">
                <span className="grid h-9 w-9 place-items-center rounded-[11px] border border-[rgba(167,139,250,0.3)] bg-[rgba(139,92,246,0.14)] text-[var(--tint)]"><Icon size={17} /></span>
                <span><span className="block text-[14px] font-semibold">{label}</span><span className="block text-xs text-muted">{hint}</span></span>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative">
          {/* orbit rings behind the card */}
          <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 hidden h-[560px] w-[560px] -translate-x-1/2 -translate-y-1/2 [perspective:900px] lg:block">
            <span className="orb3d-ring !border-[1px] opacity-40" style={{ "--tx": "72deg", animationDuration: "18s" } as React.CSSProperties} />
            <span className="orb3d-ring r2 !border-[1px] opacity-30" style={{ animationDuration: "26s" } as React.CSSProperties} />
            <span className="absolute inset-[22%] rounded-full bg-[radial-gradient(circle,rgba(124,58,237,0.35),transparent_65%)] blur-2xl" />
          </div>
          <div className="reveal relative mx-auto w-full max-w-[440px]" style={{ "--d": 3 } as React.CSSProperties}>
            <LoginForm initialError={error} fromGoogle={fromGoogle} />
          </div>
        </div>
      </div>
    </main>
  );
}
