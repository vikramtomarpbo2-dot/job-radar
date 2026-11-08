"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Sparkles, LoaderCircle, Send, ArrowUpRight, RefreshCw, CircleCheck } from "lucide-react";
import type { ApplyKit } from "@/lib/types";
import { Panel, btn } from "@/components/ui";
import { cn, gmailComposeUrl } from "@/lib/format";
import { CopyButton } from "./job-actions";

const TABS = [
  { k: "email", l: "Email" }, { k: "letter", l: "Cover letter" }, { k: "cv", l: "CV bullets" },
  { k: "prep", l: "Interview prep" }, { k: "company", l: "Company" },
] as const;
type Tab = (typeof TABS)[number]["k"];

export function KitPanel({ jobId, initialKit, recruiterEmail, aiReady, mailReady, hasCv }: {
  jobId: string; initialKit: ApplyKit | null; recruiterEmail: string; aiReady: boolean; mailReady: boolean; hasCv: boolean;
}) {
  const router = useRouter();
  const [kit, setKit] = useState(initialKit);
  const [tab, setTab] = useState<Tab>("email");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [to, setTo] = useState(recruiterEmail);
  const [subject, setSubject] = useState(initialKit?.email_subject ?? "");
  const [body, setBody] = useState(initialKit?.email_body ?? "");
  const [sendState, setSendState] = useState<"idle" | "sending" | "sent">("idle");

  async function generate() {
    setBusy(true); setErr("");
    const res = await fetch("/api/ai/kit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobId }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(data.error ?? "Couldn't create the apply kit."); return; }
    setKit(data.kit); setSubject(data.kit.email_subject ?? ""); setBody(data.kit.email_body ?? "");
  }

  async function send() {
    setSendState("sending"); setErr("");
    const res = await fetch("/api/apply/email", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId, to, subject, body }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setSendState("idle"); setErr(data.error ?? "Sending failed."); return; }
    setSendState("sent");
    router.refresh();
  }

  if (!kit) {
    return (
      <Panel strong className="p-6 md:p-7">
        <Sparkles className="text-amber" size={26} />
        <h2 className="mt-3 font-display text-2xl font-semibold tracking-tight">Apply kit</h2>
        <p className="mt-2 max-w-xl text-muted">
          AI writes a recruiter email, a cover letter, CV bullets tailored to this role, likely interview questions and a short company brief, all from your profile.
        </p>
        {err && <p className="mt-3 text-sm text-rose" role="alert">{err}</p>}
        <button onClick={generate} disabled={busy || !aiReady} className={cn(btn.base, btn.primary, "mt-5")}>
          {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Sparkles size={16} />}
          {busy ? "Writing your kit…" : "Create apply kit"}
        </button>
        {!aiReady && <p className="mt-3 text-sm text-amber">Add GEMINI_API_KEY in Vercel to turn on AI features.</p>}
      </Panel>
    );
  }

  return (
    <Panel strong className="p-5 md:p-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="font-display text-xl font-semibold tracking-tight">Apply kit</h2>
        <button onClick={generate} disabled={busy} className={cn(btn.base, btn.quiet, "px-0 py-0 text-sm")}>
          {busy ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={15} />} Rewrite
        </button>
      </div>
      <div role="tablist" className="glass-flat mb-5 flex gap-1 overflow-x-auto scroll-thin rounded-full p-1">
        {TABS.map((t) => (
          <button key={t.k} role="tab" aria-selected={tab === t.k} onClick={() => setTab(t.k)}
            className={cn("shrink-0 rounded-full px-3.5 py-1.5 text-sm transition-colors",
              tab === t.k ? "bg-[var(--glass-strong)] text-ink shadow-sm" : "text-muted hover:text-ink")}>
            {t.l}
          </button>
        ))}
      </div>
      {err && <p className="mb-3 text-sm text-rose" role="alert">{err}</p>}

      {tab === "email" && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr]">
            <input className="field" value={to} onChange={(e) => setTo(e.target.value)} placeholder="Recruiter email" aria-label="To" />
            <input className="field" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" aria-label="Subject" />
          </div>
          <textarea className="field min-h-64 resize-y leading-relaxed" value={body} onChange={(e) => setBody(e.target.value)} aria-label="Email body" />
          <div className="flex flex-wrap items-center gap-2">
            {sendState === "sent" ? (
              <span className="flex items-center gap-2 text-lagoon"><CircleCheck size={18} /> Sent and marked as applied</span>
            ) : mailReady ? (
              <button onClick={send} disabled={!to || sendState === "sending"} className={cn(btn.base, btn.primary)}>
                {sendState === "sending" ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={16} />}
                Send from Gmail{hasCv ? " with CV" : ""}
              </button>
            ) : (
              <a href={gmailComposeUrl(to, subject, body)} target="_blank" rel="noreferrer" className={cn(btn.base, btn.primary)}>
                Open in Gmail <ArrowUpRight size={16} />
              </a>
            )}
            <CopyButton text={`${subject}\n\n${body}`} label="Copy email" />
          </div>
          {!to && <p className="text-sm text-muted">No recruiter email in this posting. Add one, or use the cover letter on the job site.</p>}
          {!mailReady && <p className="text-xs text-faint">Direct sending turns on once Gmail is connected in Settings.</p>}
        </div>
      )}

      {tab === "letter" && <TextBlock text={kit.cover_letter ?? ""} />}
      {tab === "cv" && (
        <ul className="space-y-2">
          {kit.cv_bullets.map((b) => (
            <li key={b} className="glass-flat flex gap-3 rounded-2xl p-3">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-lagoon" />
              <span className="flex-1 leading-relaxed">{b}</span>
              <CopyButton text={b} />
            </li>
          ))}
        </ul>
      )}
      {tab === "prep" && (
        <ol className="space-y-3">
          {kit.interview_questions.map((q, i) => (
            <li key={q.q} className="glass-flat rounded-2xl p-4">
              <p className="font-medium"><span className="mr-2 text-lagoon tabular">{i + 1}.</span>{q.q}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{q.tip}</p>
            </li>
          ))}
        </ol>
      )}
      {tab === "company" && <TextBlock text={kit.company_brief ?? "No brief available."} />}
    </Panel>
  );
}

function TextBlock({ text }: { text: string }) {
  return (
    <div>
      <div className="glass-flat max-h-[28rem] overflow-y-auto scroll-thin whitespace-pre-line rounded-2xl p-4 leading-relaxed">{text}</div>
      <div className="mt-2 flex justify-end"><CopyButton text={text} /></div>
    </div>
  );
}
