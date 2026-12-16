"use client";
import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, Check, Copy, LoaderCircle, Power, Save, Send } from "lucide-react";
import { Chip, Panel, PanelTitle, btn } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/format";

type Status = {
  enabled: boolean; phone_number_id: string | null; waba_id: string | null; to_phone: string | null; verify_token: string;
  template: string | null; template_status: string | null; last_inbound: string | null; last_template_at: string | null;
  last_sent: string | null; last_error: string | null; last_error_at: string | null; webhook_seen: string | null;
  has_token: boolean; has_secret: boolean; pending: number;
};
const WEBHOOK = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/whatsapp`;
const WINDOW_MS = 24 * 3600_000 - 10 * 60_000;

function ago(iso: string | null, now: number) {
  if (!iso) return "never";
  const m = Math.round((now - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}
const time = (ms: number) => new Date(ms).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

function CopyField({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false);
  return (
    <div>
      <p className="mb-1 text-xs font-semibold text-muted">{label}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-xl bg-[var(--frost)] px-3 py-2 text-xs">{value}</code>
        <button type="button" aria-label={`Copy ${label}`} className={cn(btn.base, btn.soft, "px-3 py-2")}
          onClick={async () => { try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* select by hand */ } }}>
          {done ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </div>
    </div>
  );
}

/** Settings → WhatsApp Business API: official Meta Cloud API, no phone or bot to keep running. */
export function WaCloud() {
  const [s, setS] = useState<Status | null>(null);
  const [now, setNow] = useState(0);
  const [form, setForm] = useState({ phone: "", waba: "", to: "", token: "", secret: "" });
  const [filled, setFilled] = useState(false);
  const [busy, setBusy] = useState<"" | "save" | "test" | "off">("");
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try {
      const { data, error } = await createClient().rpc("wa_cloud_status");
      if (!error && data) {
        const st = data as Status;
        setS(st);
        if (!filled) {
          setForm((f) => ({ ...f, phone: st.phone_number_id ?? "", waba: st.waba_id ?? "", to: st.to_phone ? `+${st.to_phone}` : "" }));
          setFilled(true);
        }
      }
    } catch { /* offline: keep the last status */ }
    setNow(Date.now());
  }, [filled]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, 8000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);

  const windowEnds = s?.last_inbound ? new Date(s.last_inbound).getTime() + WINDOW_MS : 0;
  const open = windowEnds > now;
  const ready = Boolean(s?.enabled && s.has_token && s.phone_number_id && s.to_phone);
  const status: { text: string; tone: "good" | "amber" | "rose" | undefined } =
    !s ? { text: "Checking…", tone: undefined }
    : !s.enabled ? { text: "Off", tone: undefined }
    : !ready ? { text: "Details missing", tone: "amber" }
    : s.last_error && (!s.last_sent || s.last_error_at! > s.last_sent) ? { text: "Error", tone: "rose" }
    : !s.webhook_seen ? { text: "Webhook not connected", tone: "amber" }
    : open ? { text: `Live · free replies until ${time(windowEnds)}`, tone: "good" }
    : { text: "Connected · message it to open the 24 h window", tone: "amber" };

  async function save(enabled = true) {
    setBusy(enabled ? "save" : "off"); setMsg("");
    const { data, error } = await createClient().rpc("wa_cloud_save", {
      p_phone_number_id: form.phone, p_waba_id: form.waba, p_to: form.to,
      p_token: form.token || null, p_app_secret: form.secret || null, p_enabled: enabled,
    });
    setBusy("");
    if (error) { setMsg(error.message); return; }
    setS(data as Status);
    setForm((f) => ({ ...f, token: "", secret: "" }));
    setMsg(enabled ? "Saved ✅ Now connect the webhook in Meta (step 5), then send “hi” to your business number." : "Switched off. The phone bot (if any) takes over again.");
  }

  async function test() {
    setBusy("test"); setMsg("Sending…");
    const sb = createClient();
    const started = Date.now();
    const { data, error } = await sb.from("wa_outbox")
      .insert({ body: "✅ *Seeker’s Rest is connected* (official WhatsApp API)\nYour job alerts will arrive here 🚀\nReply *help* for commands.", kind: "test" })
      .select("id").single();
    if (error || !data) { setBusy(""); setMsg(error?.message ?? "Couldn't queue the test."); return; }
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const [{ data: row }, { data: st }] = await Promise.all([
        sb.from("wa_outbox").select("sent_at,error,attempts").eq("id", data.id).maybeSingle(),
        sb.rpc("wa_cloud_status"),
      ]);
      const cur = st as Status | null;
      if (cur) setS(cur);
      if (row?.sent_at) { setBusy(""); setMsg("Delivered ✅ Check WhatsApp."); return; }
      if (row?.error) { setBusy(""); setMsg(`Meta refused it: ${row.error}`); return; }
      if (cur?.last_template_at && new Date(cur.last_template_at).getTime() >= started - 5000) {
        setBusy(""); setMsg("WhatsApp needs you to message first: a short “reply OK” message was sent. Reply to it on WhatsApp and the test follows."); return;
      }
      if (cur?.last_error && cur.last_error_at && new Date(cur.last_error_at).getTime() >= started - 5000) {
        setBusy(""); setMsg(cur.last_error); return;
      }
    }
    setBusy(""); setMsg("Not sent yet. Send “hi” to your business number on WhatsApp, then try again.");
  }

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const input = "w-full rounded-2xl bg-[var(--glass)] px-3.5 py-2.5 text-sm outline-none ring-[var(--lagoon)] focus:ring-2";

  return (
    <Panel className="scroll-mt-24 p-5 md:p-6">
      <div id="whatsapp-api" className="relative -top-24" />
      <PanelTitle aside={<BadgeCheck size={18} className="text-lagoon" />}>WhatsApp Business API (official)</PanelTitle>
      <p className="-mt-2 mb-4 text-sm text-muted">
        Job alerts and commands (<b>apply 2</b>, <b>more</b>, <b>status</b>…) through Meta’s official WhatsApp Cloud API: no spare phone, no bans.
        Replies are free for 24 hours after you message the business number; outside that, one short “reply OK” message reopens it.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={status.tone}>{status.text}</Chip>
        {s?.last_sent && <span className="text-xs text-faint">last sent {ago(s.last_sent, now)}</span>}
        {s?.enabled && s.pending > 0 && <span className="text-xs text-faint">{s.pending} waiting</span>}
        {s?.template && <span className="text-xs text-faint">template: {s.template_status?.toLowerCase() ?? "checking"}</span>}
      </div>
      {s?.last_error && status.tone === "rose" && <p className="mt-2 text-sm text-rose-600 dark:text-rose-400">{s.last_error}</p>}

      <details className="mt-4 rounded-2xl bg-[var(--glass)] p-4 text-sm" open={!s?.has_token}>
        <summary className="cursor-pointer font-semibold">Set up in Meta (free, about 15 minutes)</summary>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-muted">
          <li><a className="underline" href="https://developers.facebook.com/apps/creation/" target="_blank" rel="noreferrer">developers.facebook.com → Create app</a> → use case <b>Connect with customers through WhatsApp</b> → pick or create a business portfolio.</li>
          <li>App → <b>WhatsApp → API Setup</b>: copy <b>Phone number ID</b> and <b>WhatsApp Business Account ID</b> (the free test number works). Under <b>To</b>, add your own WhatsApp number and enter the code.</li>
          <li>Permanent token: <a className="underline" href="https://business.facebook.com/settings/system-users" target="_blank" rel="noreferrer">Business settings → System users</a> → Add (Admin) → <b>Assign assets</b>: your app and WhatsApp account (full control) → <b>Generate token</b> → expiry <b>Never</b>, permissions <b>whatsapp_business_messaging</b> + <b>whatsapp_business_management</b>.</li>
          <li>App → <b>App settings → Basic</b> → App secret → Show → copy. Paste everything below and tap <b>Save</b>.</li>
          <li>App → <b>WhatsApp → Configuration</b> → Webhook → Edit: paste the callback URL and verify token below → Verify and save → Webhook fields → <b>messages</b> → Subscribe.</li>
          <li>On WhatsApp, send <b>hi</b> to the business number. Done: alerts arrive within seconds.</li>
        </ol>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <CopyField label="Callback URL" value={WEBHOOK} />
          <CopyField label="Verify token" value={s?.verify_token ?? "…"} />
        </div>
      </details>

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <label className="text-sm"><span className="mb-1 block text-xs font-semibold text-muted">Phone number ID</span>
          <input className={input} inputMode="numeric" value={form.phone} onChange={set("phone")} placeholder="e.g. 612345678901234" /></label>
        <label className="text-sm"><span className="mb-1 block text-xs font-semibold text-muted">WhatsApp Business Account ID</span>
          <input className={input} inputMode="numeric" value={form.waba} onChange={set("waba")} placeholder="e.g. 102345678901234" /></label>
        <label className="text-sm"><span className="mb-1 block text-xs font-semibold text-muted">Your WhatsApp number (gets the alerts)</span>
          <input className={input} inputMode="tel" value={form.to} onChange={set("to")} placeholder="+91 98765 43210" /></label>
        <label className="text-sm"><span className="mb-1 block text-xs font-semibold text-muted">Access token {s?.has_token && <span className="text-emerald-600">· saved ✓</span>}</span>
          <input className={input} type="password" autoComplete="off" value={form.token} onChange={set("token")} placeholder={s?.has_token ? "Leave empty to keep the saved token" : "Permanent System User token"} /></label>
        <label className="text-sm md:col-span-2"><span className="mb-1 block text-xs font-semibold text-muted">App secret {s?.has_secret && <span className="text-emerald-600">· saved ✓</span>}</span>
          <input className={input} type="password" autoComplete="off" value={form.secret} onChange={set("secret")} placeholder={s?.has_secret ? "Leave empty to keep the saved secret" : "App settings → Basic → App secret"} /></label>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <button onClick={() => save(true)} disabled={busy !== "" || !form.phone || !form.to || (!form.token && !s?.has_token)}
          className={cn(btn.base, btn.primary)}>
          {busy === "save" ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={15} />} {s?.enabled ? "Save" : "Save & switch on"}
        </button>
        <button onClick={test} disabled={busy !== "" || !ready} className={cn(btn.base, btn.soft)}>
          {busy === "test" ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={15} />} Send a test
        </button>
        {s?.enabled && (
          <button onClick={() => save(false)} disabled={busy !== ""} className={cn(btn.base, btn.quiet)}>
            {busy === "off" ? <LoaderCircle size={16} className="animate-spin" /> : <Power size={15} />} Switch off
          </button>
        )}
        {msg && <span className="text-sm text-muted">{msg}</span>}
      </div>
      <p className="mt-3 text-xs text-faint">
        The token and app secret are stored encrypted in your database (Vault) and never shown again. Messages only ever go to your own number.
      </p>
    </Panel>
  );
}
