"use client";
import { useCallback, useEffect, useState } from "react";
import { Clock, LoaderCircle, Play } from "lucide-react";
import { Chip, Panel, PanelTitle, btn } from "@/components/ui";
import { cn } from "@/lib/format";

type Status = {
  trigger: { last_fired_at: string | null; last_scan: string | null; last_result: { started?: boolean; reason?: string } | null } | null;
  lastRun: { started_at: string; fetched: number; new_jobs: number; errors: string[] } | null;
  configured: boolean;
};

function ago(iso: string | null | undefined, now: number) {
  if (!iso) return "never";
  const m = Math.round((now - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}

/** Settings → Hourly scans: AWS starts a scan at :05 every hour (EventBridge → Lambda → ECS Fargate); "Scan now" starts one. */
export function ScanTrigger() {
  const [st, setSt] = useState<Status | null>(null);
  const [now, setNow] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/scan", { cache: "no-store" });
      if (r.ok) setSt(await r.json());
    } catch { /* keep last */ }
    setNow(Date.now());
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, 15000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);

  const runAge = st?.lastRun ? (now - new Date(st.lastRun.started_at).getTime()) / 60000 : Infinity;
  const status: { text: string; tone: "good" | "amber" | "rose" | undefined } =
    !st ? { text: "Checking…", tone: undefined }
    : !st.configured ? { text: "Scan trigger not connected", tone: "rose" }
    : runAge < 90 ? { text: `On: last scan ${ago(st.lastRun?.started_at, now)} · ${st.lastRun?.new_jobs ?? 0} new`, tone: "good" }
    : { text: `No scan finished for ${ago(st.lastRun?.started_at, now).replace(" ago", "")}`, tone: "amber" };

  async function scanNow() {
    setBusy(true); setMsg("");
    const r = await fetch("/api/scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scan: "full" }) });
    const res = await r.json().catch(() => ({}));
    setBusy(false);
    setMsg(res.started ? "Scan started. New jobs arrive in about 5–15 minutes."
      : res.reason === "a scan is already running" ? "A scan is already running; its jobs arrive in a few minutes."
      : res.error ?? res.reason ?? "Couldn't start a scan. Try again in a minute.");
    load();
  }

  return (
    <Panel id="hourly" className="p-5 md:p-6">
      <PanelTitle aside={<Clock size={18} className="text-lagoon" />}>Hourly scans</PanelTitle>
      <p className="-mt-2 mb-4 text-sm text-muted">
        AWS starts a scan at :05 past every hour (the big one at 8:05 AM Oman time). Five scans at night rest, and the next one
        runs their searches too. Each runs for a few minutes on its own server, then stops, so you only pay for those minutes.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={status.tone}>{status.text}</Chip>
        {st?.trigger?.last_fired_at && <span className="text-xs text-faint">“Scan now” used {ago(st.trigger.last_fired_at, now)}</span>}
      </div>
      {st?.lastRun?.errors?.length ? (
        <p className="mt-2 text-xs text-faint">Last scan notes: {st.lastRun.errors.slice(0, 2).join(" · ").slice(0, 220)}</p>
      ) : null}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <button onClick={scanNow} disabled={busy || !st?.configured} className={cn(btn.base, btn.primary)}>
          {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Play size={15} />} Scan now
        </button>
        {msg && <span className="text-sm text-muted">{msg}</span>}
      </div>
    </Panel>
  );
}
