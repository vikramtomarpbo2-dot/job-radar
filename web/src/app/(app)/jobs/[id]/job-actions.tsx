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
