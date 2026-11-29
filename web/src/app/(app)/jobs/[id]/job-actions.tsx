"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Copy, Check, Sparkles, LoaderCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { STATUS_LABEL, type JobStatus } from "@/lib/types";
import { btn } from "@/components/ui";
import { cn } from "@/lib/format";

const OPTIONS: JobStatus[] = ["new", "saved", "applied", "interview", "offer", "rejected", "hidden"];

export function StatusControl({ id, status }: { id: string; status: JobStatus }) {
  const router = useRouter();
  const [value, setValue] = useState(status);
  const [busy, setBusy] = useState(false);
  async function change(next: JobStatus) {
    setBusy(true);
    setValue(next);
    const { error } = await createClient().from("jobs").update({ status: next }).eq("id", id);
    if (error) setValue(status);
    setBusy(false);
    router.refresh();
  }
  return (
    <div className="flex flex-1 gap-2 md:flex-col">
      {value !== "applied" && value !== "interview" && value !== "offer" && (
        <button onClick={() => change("applied")} disabled={busy} className={cn(btn.base, btn.ghost, "flex-1")}>Mark as applied</button>
      )}
      <label className="sr-only" htmlFor="status">Status</label>
      <select id="status" className="field flex-1 rounded-full" value={value} disabled={busy} onChange={(e) => change(e.target.value as JobStatus)}>
        {OPTIONS.map((o) => <option key={o} value={o}>{o === "new" ? "Not reviewed" : STATUS_LABEL[o]}</option>)}
      </select>
    </div>
  );
}

export function NotesBox({ id, initial }: { id: string; initial: string }) {
  const [text, setText] = useState(initial);
  const [state, setState] = useState<"saved" | "saving" | "idle">("idle");
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setState("saving");
    const t = setTimeout(async () => {
      await createClient().from("jobs").update({ notes: text }).eq("id", id);
      setState("saved");
    }, 700);
    return () => clearTimeout(t);
  }, [text, id]);
  return (
    <div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} className="field resize-y"
        placeholder="Who you spoke to, interview dates, follow-ups…" aria-label="Notes" />
      <p className="mt-1.5 h-4 text-xs text-faint">{state === "saving" ? "Saving…" : state === "saved" ? "Saved" : ""}</p>
    </div>
  );
}

export function ScoreButton({ id, scored, aiReady }: { id: string; scored: boolean; aiReady: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!aiReady) return null;
  async function run() {
    setBusy(true); setErr("");
    const res = await fetch("/api/ai/score", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [id] }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(data.error ?? "Scoring failed."); return; }
    router.refresh();
  }
  return (
    <div className="text-right">
      <button onClick={run} disabled={busy} className={cn(btn.base, btn.quiet, "px-0 py-0 text-sm")}>
        {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Sparkles size={15} />} {scored ? "Rescore" : "Score with AI"}
      </button>
      {err && <p className="mt-1 max-w-48 text-xs text-rose">{err}</p>}
    </div>
  );
}

export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button aria-label={label} title={label}
      onClick={async () => { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1400); }}
      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted hover:bg-[var(--glass-strong)] hover:text-ink">
      {done ? <Check size={15} className="text-lagoon" /> : <Copy size={15} />}
    </button>
  );
}

type InterviewJob = { id: string; title: string; company: string; location: string; status: JobStatus; interview_at: string | null; interview_note: string };

const pad = (n: number) => String(n).padStart(2, "0");
const toLocalInput = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const utcStamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

function calendarLinks(job: InterviewJob, iso: string) {
  const start = new Date(iso);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  const text = `Interview: ${job.title}${job.company ? ` at ${job.company}` : ""}`;
  const details = `${job.interview_note || ""}\n\nPractise: ${window.location.origin}/jobs/${job.id}/interview`.trim();
  const google = `https://calendar.google.com/calendar/render?${new URLSearchParams({
    action: "TEMPLATE", text, dates: `${utcStamp(start)}/${utcStamp(end)}`, details, location: job.location || "",
  }).toString()}`;
  const esc = (s: string) => s.replace(/[\;,]/g, (m) => `\\${m}`).replace(/\n/g, "\\n");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Vikram Job Search//EN", "BEGIN:VEVENT", `UID:${job.id}@job-finder`,
    `DTSTAMP:${utcStamp(new Date())}`, `DTSTART:${utcStamp(start)}`, `DTEND:${utcStamp(end)}`, `SUMMARY:${esc(text)}`,
    `DESCRIPTION:${esc(details)}`, `LOCATION:${esc(job.location || "")}`,
    "BEGIN:VALARM", "TRIGGER:-PT1H", "ACTION:DISPLAY", "DESCRIPTION:Interview in 1 hour", "END:VALARM", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  return { google, ics };
}

export function InterviewBox({ job }: { job: InterviewJob }) {
  const router = useRouter();
  const [when, setWhen] = useState(() => toLocalInput(job.interview_at));
  const [note, setNote] = useState(job.interview_note);
  const [saved, setSaved] = useState(job.interview_at);
  const [busy, setBusy] = useState(false);

  async function save(clear = false) {
    setBusy(true);
    const iso = clear || !when ? null : new Date(when).toISOString();
    const patch: Record<string, unknown> = { interview_at: iso, interview_note: clear ? "" : note };
    if (iso && ["new", "saved", "applied"].includes(job.status)) patch.status = "interview";
    const { error } = await createClient().from("jobs").update(patch).eq("id", job.id);
    setBusy(false);
    if (error) return;
    setSaved(iso);
    if (clear) { setWhen(""); setNote(""); }
    router.refresh();
  }
  function openGoogle() {
    if (saved) window.open(calendarLinks(job, saved).google, "_blank", "noopener");
  }
  function downloadIcs() {
    if (!saved) return;
    const blob = new Blob([calendarLinks(job, saved).ics], { type: "text/calendar" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `interview-${(job.company || "job").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.ics`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-2">
        <label className="text-sm text-muted" htmlFor="iv-when">Date and time</label>
        <input id="iv-when" type="datetime-local" className="field" value={when} onChange={(e) => setWhen(e.target.value)} suppressHydrationWarning />
        <input className="field" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Interviewer, meeting link or address" aria-label="Interview note" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => save()} disabled={busy || !when} className={cn(btn.base, btn.primary)}>
          {busy && <LoaderCircle size={16} className="animate-spin" />}{saved ? "Update" : "Save interview"}
        </button>
        {saved && <button onClick={() => save(true)} disabled={busy} className={cn(btn.base, btn.quiet, "px-2")}>Remove</button>}
      </div>
      {saved && (
        <div className="flex flex-wrap gap-2 pt-1">
          <button onClick={openGoogle} className={cn(btn.base, btn.ghost, "py-2 text-sm")}>Add to Google Calendar</button>
          <button onClick={downloadIcs} className={cn(btn.base, btn.ghost, "py-2 text-sm")}>Download .ics</button>
        </div>
      )}
      <p className="text-xs text-faint">Telegram reminds you on the morning of the interview, with a link to practise.</p>
    </div>
  );
}
