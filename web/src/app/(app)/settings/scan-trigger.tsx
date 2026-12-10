"use client";
import { useCallback, useEffect, useState } from "react";
import { Clock, KeyRound, LoaderCircle, Play } from "lucide-react";
import { Chip, Panel, PanelTitle, btn } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/format";

type Status = { token_set: boolean; token_set_at: string | null; last_fired_at: string | null; last_scan: string | null;
  last_status: number | null; last_error: string | null };

const NEW_TOKEN = "https://github.com/settings/personal-access-tokens/new?name=Seekers+Rest+hourly+scan"
  + "&description=Starts+the+hourly+job+scan&target_name=vikramtomarpbo2-dot&expires_in=365&actions=write";
const RUNS = "https://github.com/vikramtomarpbo2-dot/job-radar/actions";

function ago(iso: string | null, now: number) {
  if (!iso) return "never";
  const m = Math.round((now - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}

/** Settings → Hourly scans: the database starts the GitHub scan every hour (GitHub's own timer skips many). */
export function ScanTrigger() {
  const [st, setSt] = useState<Status | null>(null);
  const [now, setNow] = useState(0);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "scan">("");
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try {
      const { data } = await createClient().rpc("scan_trigger_status");
      const row = (Array.isArray(data) ? data[0] : data) as Status | undefined;
      if (row) setSt(row);
    } catch { /* keep last */ }
    setNow(Date.now());
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, 15000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);

  const ok = st?.last_status != null && st.last_status >= 200 && st.last_status < 300;
  const status: { text: string; tone: "good" | "amber" | "rose" | undefined } =
    !st?.token_set ? { text: "Off: GitHub's own timer only (skips many hours)", tone: "amber" }
    : !st.last_fired_at ? { text: "On: first scan starts at :05 past the hour", tone: "good" }
    : ok ? { text: `On: last scan started ${ago(st.last_fired_at, now)} (${st.last_scan})`, tone: "good" }
    : st.last_status === 401 || st.last_status === 403 || st.last_status === 404
      ? { text: `GitHub refused the key (${st.last_status}): make a new one below`, tone: "rose" }
    : st.last_status == null ? { text: `Starting… (${ago(st.last_fired_at, now)})`, tone: "amber" }
    : { text: `Last start failed (${st.last_status})`, tone: "rose" };

  async function save() {
    if (!token.trim().startsWith("github_pat_") && !token.trim().startsWith("ghp_")) {
      setMsg("That doesn't look like a GitHub token (it starts with github_pat_)."); return;
    }
    setBusy("save"); setMsg("");
    const { error } = await createClient().rpc("set_scan_token", { p_token: token.trim() });
    setBusy("");
    if (error) { setMsg(error.message); return; }
    setToken(""); setMsg("Saved. Checking the key with a scan now…");
    await scanNow(true);
  }

  async function scanNow(quiet = false) {
    setBusy("scan"); if (!quiet) setMsg("");
    const { error } = await createClient().rpc("scan_now");
    if (error) { setBusy(""); setMsg(error.message); return; }
    await new Promise((r) => setTimeout(r, 4000));
    await load();
    setBusy("");
    setMsg("Scan started. New jobs arrive in about 10–15 minutes (WhatsApp + Telegram).");
  }

  return (
    <Panel className="scroll-mt-24 p-5 md:p-6">
      <div id="hourly" className="relative -top-24" />
      <PanelTitle aside={<Clock size={18} className="text-lagoon" />}>Hourly scans</PanelTitle>
      <p className="-mt-2 mb-4 text-sm text-muted">
        GitHub&apos;s own timer skips many hours. With a GitHub key saved here, Seeker&apos;s Rest starts a scan at 5 minutes past every hour, all day.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {st ? <Chip tone={status.tone}>{status.text}</Chip> : <Chip>Checking…</Chip>}
        {st?.last_error && !ok && <span className="text-xs text-faint">{st.last_error.slice(0, 140)}</span>}
      </div>

      {!st?.token_set && (
        <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-muted">
          <li>Open <a className="underline" href={NEW_TOKEN} target="_blank" rel="noreferrer">GitHub → new fine-grained token</a> (sign in if asked).</li>
          <li>Repository access: <b>Only select repositories → job-radar</b>.</li>
          <li>Permissions → Repository → <b>Actions: Read and write</b>. Nothing else.</li>
          <li>Tap <b>Generate token</b>, copy it (starts with <code>github_pat_</code>) and paste it below.</li>
        </ol>
      )}

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)}
          placeholder={st?.token_set ? "Saved ✓  (paste a new key to replace it)" : "github_pat_…"}
          className="min-w-0 flex-1 rounded-full bg-[var(--glass)] px-4 py-2.5 text-sm outline-none ring-[var(--lagoon)] focus:ring-2" />
        <button onClick={save} disabled={busy !== "" || !token.trim()} className={cn(btn.base, btn.primary)}>
          {busy === "save" ? <LoaderCircle size={16} className="animate-spin" /> : <KeyRound size={15} />} Save key
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button onClick={() => scanNow()} disabled={busy !== "" || !st?.token_set} className={cn(btn.base, btn.soft)}>
          {busy === "scan" ? <LoaderCircle size={16} className="animate-spin" /> : <Play size={15} />} Scan now
        </button>
        <a href={RUNS} target="_blank" rel="noreferrer" className={cn(btn.base, btn.quiet, "px-2")}>See runs on GitHub</a>
        {msg && <span className="text-sm text-muted">{msg}</span>}
      </div>
      <p className="mt-3 text-xs text-faint">The key is stored encrypted in your database (Supabase Vault) and can only start scans.</p>
    </Panel>
  );
}
