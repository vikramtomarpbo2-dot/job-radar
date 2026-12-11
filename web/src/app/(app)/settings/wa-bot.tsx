"use client";
import { useCallback, useEffect, useState } from "react";
import { Check, Copy, KeyRound, LoaderCircle, Send, Smartphone } from "lucide-react";
import { Chip, Panel, PanelTitle, btn } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/format";

type BotRun = { seen: string; state: string | null; version: string | null; detail: string | null };
type Bot = { key_created_at: string | null; last_seen: string | null; state: string | null; detail: string | null; version: string | null;
  bots: Record<string, BotRun> | null };
const SETUP = "https://raw.githubusercontent.com/vikramtomarpbo2-dot/job-radar/main/wa-bot/setup.sh";

function ago(iso: string | null, now: number) {
  if (!iso) return "never";
  const m = Math.round((now - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}

async function sha256Hex(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function newKey() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Settings → WhatsApp phone bot: a spare phone + SIM sends your job alerts on WhatsApp, free. */
export function WaBot() {
  const [bot, setBot] = useState<Bot | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [now, setNow] = useState(0);
  const [command, setCommand] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState<"" | "key" | "test">("");
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try {
      const { data, error } = await createClient().from("wa_bot").select("key_created_at,last_seen,state,detail,version,bots").eq("id", 1).maybeSingle();
      if (!error) setBot((data as Bot | null) ?? null);
    } catch { /* offline: keep the last status */ }
    setNow(Date.now());
    setLoaded(true);
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, 8000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);

  const seenMin = bot?.last_seen ? (now - new Date(bot.last_seen).getTime()) / 60000 : Infinity;
  const online = seenMin < 2;
  const status: { text: string; tone: "good" | "amber" | "rose" | undefined } =
    !bot?.key_created_at ? { text: "Not set up", tone: undefined }
    : !bot.last_seen ? { text: "Waiting for the spare phone", tone: "amber" }
    : bot.state === "logged_out" ? { text: "Unlinked from WhatsApp", tone: "rose" }
    : !online ? { text: `Offline · last seen ${ago(bot.last_seen, now)}`, tone: "rose" }
    : bot.state === "pairing" ? { text: "Waiting for pairing", tone: "amber" }
    : bot.state === "connected" ? { text: "Connected", tone: "good" }
    : { text: bot.state ?? "Starting", tone: "amber" };
  // each bot (phone, cloud) reports separately; show a pairing code from whichever is waiting
  const runs = Object.entries(bot?.bots ?? {}).map(([name, r]) => ({ name, ...r, live: now - new Date(r.seen).getTime() < 120000 }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const pairingRun = runs.find((r) => r.live && r.state === "pairing" && r.detail);
  const pairingCode = pairingRun ? pairingRun.detail!.replace(/^Pairing code\s*/i, "")
    : online && bot?.state === "pairing" ? bot.detail?.replace(/^Pairing code\s*/i, "") : "";

  async function createKey() {
    if (bot?.key_created_at && !confirm("Make a new key? The phone bot stops until you run the new command on the spare phone.")) return;
    setBusy("key"); setMsg("");
    const key = newKey();
    const { error } = await createClient().from("wa_bot").upsert({
      id: 1, key_hash: await sha256Hex(key), key_created_at: new Date().toISOString(), last_seen: null, state: null, detail: null,
    });
    setBusy("");
    if (error) { setMsg(error.message); return; }
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL, pub = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    setCommand(`pkg install -y curl && curl -fsSLo setup.sh ${SETUP} && bash setup.sh '${url}' '${pub}' '${key}'`);
    load();
  }

  async function copy() {
    try { await navigator.clipboard.writeText(command); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { setMsg("Couldn't copy: select the text and copy it by hand."); }
  }

  async function test() {
    setBusy("test"); setMsg("Queued. Waiting for the spare phone…");
    const sb = createClient();
    const { data, error } = await sb.from("wa_outbox")
      .insert({ body: "✅ *Seeker’s Rest is connected*\nYour job alerts will arrive here 🚀", kind: "test" })
      .select("id").single();
    if (error || !data) { setBusy(""); setMsg(error?.message ?? "Couldn't queue the test."); return; }
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const { data: row } = await sb.from("wa_outbox").select("sent_at,error,attempts").eq("id", data.id).maybeSingle();
      if (row?.sent_at) { setBusy(""); setMsg("Delivered ✅ Check WhatsApp on your main phone."); return; }
      if (row && row.attempts >= 5) { setBusy(""); setMsg(`The spare phone couldn't send it: ${row.error ?? "unknown error"}`); return; }
    }
    setBusy("");
    setMsg("Not sent yet. Is Termux running on the spare phone with internet? It will still go out when the phone is back.");
  }

  return (
    <Panel className="scroll-mt-24 p-5 md:p-6">
      <div id="whatsapp" className="relative -top-24" />
      <PanelTitle aside={<Smartphone size={18} className="text-lagoon" />}>WhatsApp phone bot</PanelTitle>
      <p className="-mt-2 mb-4 text-sm text-muted">
        Free WhatsApp alerts: your spare phone (with its own SIM) sends every job alert to your main number. No Meta or Twilio account needed.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {loaded ? <Chip tone={status.tone}>{status.text}</Chip> : <Chip>Checking…</Chip>}
        {bot?.last_seen && online && <span className="text-xs text-faint">checked in {ago(bot.last_seen, now)}{bot.version ? ` · ${bot.version}` : ""}</span>}
        {bot?.detail && !pairingCode && <span className="text-xs text-faint">{bot.detail}</span>}
      </div>

      {runs.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {runs.map((r) => (
            <Chip key={r.name} tone={!r.live ? "rose" : r.state === "connected" ? "good" : "amber"}>
              {r.name === "cloud" ? "☁️ Cloud" : r.name === "render" ? "🌐 Render" : r.name === "phone" ? "📱 Phone" : r.name}: {!r.live ? `offline · ${ago(r.seen, now)}` : r.state ?? "starting"}
            </Chip>
          ))}
        </div>
      )}

      {pairingCode && (
        <div className="mt-4 rounded-2xl bg-[var(--glass)] p-4">
          <p className="text-sm text-muted">{pairingRun && pairingRun.name !== "phone" ? `${pairingRun.name === "render" ? "Render" : "Cloud"} bot: ` : ""}On the spare phone: WhatsApp → ⋮ → Linked devices → Link a device → <b>Link with phone number instead</b>, then type:</p>
          <p className="mt-2 font-mono text-3xl font-extrabold tracking-[0.2em]">{pairingCode}</p>
        </div>
      )}

      {command && (
        <div className="mt-4 rounded-2xl bg-[var(--glass)] p-4">
          <p className="mb-2 text-sm font-semibold">Paste this into Termux on the spare phone (shown once):</p>
          <code className="block max-h-32 overflow-auto break-all rounded-xl bg-[var(--frost)] p-3 text-xs">{command}</code>
          <button onClick={copy} className={cn(btn.base, btn.soft, "mt-3 py-2")}>{copied ? <Check size={15} /> : <Copy size={15} />} {copied ? "Copied" : "Copy command"}</button>
          <p className="mt-2 text-xs text-faint">Easiest: open this page on the spare phone and copy from there. Treat it like a password.</p>
        </div>
      )}

      <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-muted">
        <li>Spare phone: put in the spare SIM and set up WhatsApp on that number.</li>
        <li>Install <b>Termux</b> from <a className="underline" href="https://f-droid.org/packages/com.termux/" target="_blank" rel="noreferrer">F-Droid</a> (the Play Store version is outdated).</li>
        <li>Tap <b>Create bot key</b> below, copy the command, paste it into Termux and press Enter. Type both numbers when asked.</li>
        <li>Type the pairing code into WhatsApp on the spare phone (it also shows up here).</li>
        <li>Keep the spare phone on charger and Wi-Fi. Turn off battery optimisation for Termux. Optional: <a className="underline" href="https://f-droid.org/packages/com.termux.boot/" target="_blank" rel="noreferrer">Termux:Boot</a> restarts the bot after a reboot.</li>
      </ol>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <button onClick={createKey} disabled={busy !== ""} className={cn(btn.base, bot?.key_created_at ? btn.soft : btn.primary)}>
          {busy === "key" ? <LoaderCircle size={16} className="animate-spin" /> : <KeyRound size={15} />} {bot?.key_created_at ? "New bot key" : "Create bot key"}
        </button>
        <button onClick={test} disabled={busy !== "" || !bot?.key_created_at} className={cn(btn.base, btn.soft)}>
          {busy === "test" ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={15} />} Send a test
        </button>
        {msg && <span className="text-sm text-muted">{msg}</span>}
      </div>
      <p className="mt-3 text-xs text-faint">
        Uses WhatsApp Web’s protocol (unofficial), so only use a spare number. It only ever messages your own number.
      </p>
    </Panel>
  );
}
