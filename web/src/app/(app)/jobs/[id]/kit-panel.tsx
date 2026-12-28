"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Sparkles, LoaderCircle, Send, ArrowUpRight, RefreshCw, CircleCheck, FileText, UserRound, Users, Mic, Clock, TriangleAlert, Inbox } from "lucide-react";
import type { ApplyKit, Outbox } from "@/lib/types";
import { createClient } from "@/lib/db/client";
import { Panel, Chip, btn } from "@/components/ui";
import { cn, gmailComposeUrl, recruiterSearchUrl, timeAgo } from "@/lib/format";
import { atsReport } from "@/lib/keywords";
import { CopyButton } from "./job-actions";

const TABS = [
  { k: "email", l: "Email" }, { k: "letter", l: "Cover letter" }, { k: "cv", l: "Tailored CV" },
  { k: "form", l: "Form answers" }, { k: "outreach", l: "Outreach" }, { k: "followup", l: "Follow-up" },
  { k: "prep", l: "Interview prep" }, { k: "company", l: "Company" },
] as const;
export type KitTab = (typeof TABS)[number]["k"];
type Extra = "cv" | "outreach" | "followup" | "form";

export function KitPanel({ jobId, company, initialKit, initialOutbox, initialTab, recruiterEmail, aiReady, mailReady, hasCv, hasCvText, appliedDays, ask }: {
  jobId: string; company: string; initialKit: ApplyKit | null; initialOutbox: Outbox | null; initialTab?: string; recruiterEmail: string;
  aiReady: boolean; mailReady: boolean; hasCv: boolean; hasCvText: boolean; appliedDays: number | null; ask: string[];
}) {
  const router = useRouter();
  const [kit, setKit] = useState(initialKit);
  const [tab, setTab] = useState<KitTab>(TABS.some((t) => t.k === initialTab) ? (initialTab as KitTab) : "email");
  const [busy, setBusy] = useState<"" | "kit" | Extra>("");
  const [err, setErr] = useState("");
  const [outbox, setOutbox] = useState(initialOutbox);
  const [to, setTo] = useState(initialOutbox?.to_email ?? recruiterEmail);
  const [subject, setSubject] = useState(initialOutbox?.subject ?? initialKit?.email_subject ?? "");
  const [body, setBody] = useState(initialOutbox?.body ?? initialKit?.email_body ?? "");
  const [fuSubject, setFuSubject] = useState(initialKit?.followup?.subject ?? "");
  const [fuBody, setFuBody] = useState(initialKit?.followup?.body ?? "");
  const [questions, setQuestions] = useState("");
  const [sendState, setSendState] = useState<"idle" | "sending" | "sent">("idle");
  const core = Boolean(kit?.email_body || kit?.cover_letter);
  const hasEmail = Boolean(core || outbox);
  const locked = outbox?.state === "sent" || outbox?.state === "approved";
  const ats = kit?.tailored_cv ? atsReport(kit.tailored_cv, ask) : null;

  /** Queue the email for the scanner to send (used when the app itself has no Gmail password), or change its state. */
  async function setQueue(state: Outbox["state"]) {
    setErr("");
    const row = { job_id: jobId, to_email: to.trim(), subject, body, state, mode: outbox?.mode ?? "manual" as const,
      approved_at: state === "approved" ? new Date().toISOString() : null, attempts: 0, error: null };
    const { data, error } = await createClient().from("outbox").upsert(row).select().single();
    if (error) { setErr(error.message); return; }
    setOutbox(data as Outbox);
  }

  async function post(url: string, payload: object, which: "kit" | Extra) {
    setBusy(which); setErr("");
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const data = await res.json().catch(() => ({}));
    setBusy("");
    if (!res.ok) { setErr(data.error ?? "The AI couldn't finish. Try again."); return; }
    const k = data.kit as ApplyKit;
    setKit(k);
    if (which === "kit") { setSubject(k.email_subject ?? ""); setBody(k.email_body ?? ""); }
    if (which === "followup") { setFuSubject(k.followup?.subject ?? ""); setFuBody(k.followup?.body ?? ""); }
  }
  const generate = () => post("/api/ai/kit", { jobId }, "kit");
  const extra = (kind: Extra) => post("/api/ai/extra", { jobId, kind, questions }, kind);

  async function send() {
    setSendState("sending"); setErr("");
    const res = await fetch("/api/apply/email", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId, to, subject, body }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setSendState("idle"); setErr(data.error ?? "Sending failed."); return; }
    setSendState("sent");
    setOutbox((o) => ({ ...(o ?? { job_id: jobId, mode: "manual", error: null, created_at: new Date().toISOString(), approved_at: null }),
      to_email: to, subject, body, state: "sent", sent_at: new Date().toISOString() } as Outbox));
    router.refresh();
  }

  const coreCta = (
    <div className="glass-flat rounded-2xl p-5">
      <p className="max-w-xl text-muted">
        AI writes a recruiter email, a cover letter, CV bullets, likely interview questions and a company brief for this role, all from your profile.
      </p>
      <button onClick={generate} disabled={!!busy || !aiReady} className={cn(btn.base, btn.primary, "mt-4")}>
        {busy === "kit" ? <LoaderCircle size={16} className="animate-spin" /> : <Sparkles size={16} />}
        {busy === "kit" ? "Writing your kit…" : "Create apply kit"}
      </button>
    </div>
  );
  const extraCta = (kind: Extra, text: string, label: string, disabled = false) => (
    <div className="glass-flat rounded-2xl p-5">
      <p className="max-w-xl text-muted">{text}</p>
      <button onClick={() => extra(kind)} disabled={!!busy || !aiReady || disabled} className={cn(btn.base, btn.primary, "mt-4")}>
        {busy === kind ? <LoaderCircle size={16} className="animate-spin" /> : <Sparkles size={16} />}
        {busy === kind ? "Writing…" : label}
      </button>
    </div>
  );
  const rewrite = (kind: "kit" | Extra) => (
    <button onClick={() => (kind === "kit" ? generate() : extra(kind))} disabled={!!busy}
      className={cn(btn.base, btn.quiet, "px-0 py-0 text-sm")}>
      {busy === kind ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={15} />} Rewrite
    </button>
  );

  return (
    <Panel strong className="p-5 md:p-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="font-display text-[22px] leading-tight">Apply kit</h2>
        <Link href={`/jobs/${jobId}/interview`} className={cn(btn.base, btn.soft, "py-2 text-sm")}><Mic size={15} /> Mock interview</Link>
      </div>
      <div role="tablist" aria-label="Apply kit" className="mb-5 flex gap-1 overflow-x-auto scroll-thin rounded-full bg-[var(--glass)] p-1">
        {TABS.map((t) => (
          <button key={t.k} role="tab" aria-selected={tab === t.k} onClick={() => { setTab(t.k); setErr(""); }}
            className={cn("shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition-colors duration-200",
              tab === t.k ? "bg-[var(--c-yellow)] text-[var(--c-ink)]" : "text-muted hover:text-ink")}>
            {t.l}
          </button>
        ))}
      </div>
      {err && <p className="mb-3 text-sm text-rose" role="alert">{err}</p>}
      {!aiReady && <p className="mb-3 text-sm text-amber">Add GEMINI_API_KEY to the app’s environment variables to turn on AI features.</p>}

      {tab === "email" && (!hasEmail ? coreCta : (
        <div className="space-y-3">
          {outbox && <OutboxBanner o={outbox} onChange={setQueue} />}
          {!locked && core && <div className="flex justify-end">{rewrite("kit")}</div>}
          <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr]">
            <input className="field" value={to} onChange={(e) => setTo(e.target.value)} placeholder="Recruiter email" aria-label="To" disabled={locked} />
            <input className="field" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" aria-label="Subject" disabled={locked} />
          </div>
          <textarea className="field min-h-64 resize-y leading-relaxed" value={body} onChange={(e) => setBody(e.target.value)} aria-label="Email body" disabled={locked} />
          {!locked && (
            <div className="flex flex-wrap items-center gap-2">
              {sendState === "sent" ? (
                <span className="flex items-center gap-2 text-lagoon"><CircleCheck size={18} /> Sent and marked as applied</span>
              ) : mailReady ? (
                <button onClick={send} disabled={!to || sendState === "sending"} className={cn(btn.base, btn.primary)}>
                  {sendState === "sending" ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={16} />}
                  Send from Gmail{hasCv ? " with CV" : ""}
                </button>
              ) : (
                <button onClick={() => setQueue("approved")} disabled={!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim()) || !subject || !body}
                  className={cn(btn.base, btn.primary)}>
                  <Send size={16} /> Send from Gmail{hasCv ? " with CV" : ""}
                </button>
              )}
              <a href={gmailComposeUrl(to, subject, body)} target="_blank" rel="noreferrer" className={cn(btn.base, btn.ghost)}>
                Open in Gmail <ArrowUpRight size={16} />
              </a>
              <CopyButton text={`${subject}\n\n${body}`} label="Copy email" />
            </div>
          )}
          {!to && !locked && <p className="text-sm text-muted">No recruiter email in this posting. Add one, or use the cover letter on the job site.</p>}
          {!mailReady && !locked && <p className="text-xs text-faint">Send goes out from your Gmail with the next hourly scan, with your CV attached.</p>}
        </div>
      ))}

      {tab === "letter" && (!kit?.cover_letter ? coreCta : (
        <><div className="mb-2 flex justify-end">{rewrite("kit")}</div><TextBlock text={kit?.cover_letter ?? ""} /></>
      ))}

      {tab === "cv" && (
        <div className="space-y-4">
          {!kit?.tailored_cv ? extraCta("cv",
            hasCvText ? "AI rewrites your CV for this job: headline, summary, skills and bullets reordered around what the role asks for. Every fact stays true to your CV. You get a clean one-page layout to save as PDF."
              : "Upload your CV on the Profile page first, then AI can tailor it to this job.",
            "Tailor my CV", !hasCvText) : (
            <div className="glass-flat rounded-2xl p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-display text-2xl leading-tight">{kit.tailored_cv.headline || kit.tailored_cv.name}</p>
                  <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">{kit.tailored_cv.summary}</p>
                </div>
                <span className="shrink-0">{rewrite("cv")}</span>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">{kit.tailored_cv.skills.slice(0, 10).map((s) => <Chip key={s} tone="lagoon">{s}</Chip>)}</div>
              {ats && (
                <div className="mt-4 border-t border-[var(--stroke)] pt-4 text-sm">
                  <p className="font-semibold">{ats.have.length} of the {ask.length} keywords in this posting are in this CV ({ats.score}%)</p>
                  <p className="mt-1.5 text-muted">Shown: {ats.have.join(", ") || "none"}</p>
                  {ats.missing.length > 0 && <p className="mt-1 text-muted">Not in your CV: {ats.missing.join(", ")}</p>}
                </div>
              )}
              <a href={`/cv/${jobId}`} target="_blank" rel="noreferrer" className={cn(btn.base, btn.primary, "mt-4")}>
                <FileText size={16} /> Open CV and save as PDF
              </a>
            </div>
          )}
          {!!kit?.cv_bullets?.length && (
            <div>
              <p className="mb-2 text-sm text-muted">Quick bullets to paste</p>
              <ul className="space-y-2">
                {kit.cv_bullets.map((b) => (
                  <li key={b} className="glass-flat flex gap-3 rounded-2xl p-3">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--lagoon)]" />
                    <span className="flex-1 leading-relaxed">{b}</span>
                    <CopyButton text={b} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {tab === "form" && (
        <div className="space-y-4">
          <div>
            <label htmlFor="qs" className="mb-1.5 block text-sm text-muted">Extra questions from the application form (optional, one per line)</label>
            <textarea id="qs" className="field min-h-20 resize-y" value={questions} onChange={(e) => setQuestions(e.target.value)}
              placeholder="e.g. Describe your experience with SAP PM" />
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <button onClick={() => extra("form")} disabled={!!busy || !aiReady} className={cn(btn.base, btn.primary)}>
                {busy === "form" ? <LoaderCircle size={16} className="animate-spin" /> : <Sparkles size={16} />}
                {kit?.form_answers ? "Rewrite answers" : "Write form answers"}
              </button>
              <Link href="/profile#autofill" className="text-sm text-muted hover:text-ink">Autofill name, email & phone with one click →</Link>
            </div>
          </div>
          {kit?.form_answers?.map((a) => (
            <div key={a.question} className="glass-flat rounded-2xl p-4">
              <div className="flex items-start justify-between gap-3">
                <p className="font-medium">{a.question}</p><CopyButton text={a.answer} />
              </div>
              <p className="mt-1.5 whitespace-pre-line text-[15px] leading-relaxed text-muted">{a.answer}</p>
            </div>
          ))}
        </div>
      )}

      {tab === "outreach" && (
        <div className="space-y-4">
          {!kit?.outreach ? extraCta("outreach", "AI drafts a LinkedIn connection note, a recruiter message and a referral request for an employee at this company.", "Write outreach") : (
            <>
              <div className="flex justify-end">{rewrite("outreach")}</div>
              <Draft title="Connection note" hint={`${kit.outreach.connection_note.length}/300`} text={kit.outreach.connection_note} />
              <Draft title="Message to the recruiter" text={kit.outreach.recruiter_message} />
              <Draft title="Referral request to an employee" text={kit.outreach.referral_request} />
            </>
          )}
          {company && (
            <div className="flex flex-wrap gap-2">
              <a href={recruiterSearchUrl(company)} target="_blank" rel="noreferrer" className={cn(btn.base, btn.ghost)}><UserRound size={16} /> Find recruiters</a>
              <a href={`https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(company)}`} target="_blank" rel="noreferrer"
                className={cn(btn.base, btn.ghost)}><Users size={16} /> Find employees</a>
            </div>
          )}
        </div>
      )}

      {tab === "followup" && (
        <div className="space-y-3">
          {appliedDays != null && <p className="text-sm text-muted">You applied {appliedDays === 0 ? "today" : `${appliedDays} day${appliedDays === 1 ? "" : "s"} ago`}.</p>}
          {!kit?.followup ? extraCta("followup", "AI writes a short, polite follow-up email that restates your interest and one strong reason you fit.", "Write follow-up") : (
            <>
              <div className="flex justify-end">{rewrite("followup")}</div>
              <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr]">
                <input className="field" value={to} onChange={(e) => setTo(e.target.value)} placeholder="Recruiter email" aria-label="To" />
                <input className="field" value={fuSubject} onChange={(e) => setFuSubject(e.target.value)} aria-label="Subject" />
              </div>
              <textarea className="field min-h-48 resize-y leading-relaxed" value={fuBody} onChange={(e) => setFuBody(e.target.value)} aria-label="Follow-up email" />
              <div className="flex items-center gap-2">
                <a href={gmailComposeUrl(to, fuSubject, fuBody)} target="_blank" rel="noreferrer" className={cn(btn.base, btn.primary)}>
                  Open in Gmail <ArrowUpRight size={16} />
                </a>
                <CopyButton text={`${fuSubject}\n\n${fuBody}`} label="Copy follow-up" />
              </div>
            </>
          )}
        </div>
      )}

      {tab === "prep" && (!kit?.interview_questions?.length ? coreCta : (
        <ol className="space-y-3">
          {kit?.interview_questions.map((q, i) => (
            <li key={q.q} className="glass-flat rounded-2xl p-4">
              <p className="font-medium"><span className="mr-2 text-lagoon tabular">{i + 1}.</span>{q.q}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{q.tip}</p>
            </li>
          ))}
        </ol>
      ))}
      {tab === "company" && (!kit?.company_brief ? coreCta : <TextBlock text={kit.company_brief} />)}
    </Panel>
  );
}

function OutboxBanner({ o, onChange }: { o: Outbox; onChange: (s: Outbox["state"]) => void }) {
  const auto = o.mode === "auto" ? " automatically" : "";
  const box = (tone: string, icon: React.ReactNode, text: React.ReactNode, actions?: React.ReactNode) => (
    <div className={cn("glass-flat flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3", tone)}>
      {icon}<p className="min-w-0 flex-1 text-sm">{text}</p>{actions}
    </div>
  );
  const small = cn(btn.base, btn.ghost, "py-1.5 text-sm");
  if (o.state === "sent") return box("text-lagoon", <CircleCheck size={18} />, <>Sent{auto} to {o.to_email} {o.sent_at && <span className="text-muted" suppressHydrationWarning>{timeAgo(o.sent_at)}</span>}</>);
  if (o.state === "approved") return box("", <Clock size={18} className="text-amber" />,
    <>Queued. It goes out from your Gmail with the next scan (within the hour).</>,
    <button onClick={() => onChange("skipped")} className={small}>Cancel</button>);
  if (o.state === "draft") return box("", <Inbox size={18} className="text-amber" />,
    <>AI drafted this for you{o.mode === "review" ? " (also sent to Telegram)" : ""}. Check it, then send.</>,
    <button onClick={() => onChange("skipped")} className={small}>Don&apos;t send</button>);
  if (o.state === "failed") return box("text-rose", <TriangleAlert size={18} />, <>Sending failed: {o.error ?? "unknown error"}</>,
    <button onClick={() => onChange("approved")} className={small}>Try again</button>);
  return box("text-muted", <Inbox size={18} />, <>You chose not to send this one. Edit it and press Send if you change your mind.</>);
}

function Draft({ title, text, hint }: { title: string; text: string; hint?: string }) {
  return (
    <div className="glass-flat rounded-2xl p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="font-medium">{title}</p>
        <span className="flex items-center gap-2 text-xs text-faint">{hint}<CopyButton text={text} /></span>
      </div>
      <p className="mt-1.5 whitespace-pre-line text-[15px] leading-relaxed text-muted">{text}</p>
    </div>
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
