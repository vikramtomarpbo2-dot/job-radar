// Official WhatsApp (Meta WhatsApp Cloud API) for Seeker's Rest.
//
//  GET  ?hub.mode=subscribe&hub.verify_token=…   Meta's webhook check (token shown in Settings → WhatsApp Business API)
//  POST (Meta, X-Hub-Signature-256)              your replies: "apply 2", "more", "status"… answered right away
//  POST (database, x-cron-key)                   send everything waiting in wa_outbox
//
// WhatsApp lets a business send free-form messages for 24 hours after you last messaged it. Inside that window
// every alert goes out as normal text (free). Outside it, one template ("You have N updates… reply OK") is sent at
// most every 6 hours; your reply opens the window and the queue goes out. Settings and secrets come from the
// database (wa_cloud_config); deploy with verify_jwt off: Meta and the database authenticate as described above.
import { createClient } from "npm:@supabase/supabase-js@2";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const GRAPH = "https://graph.facebook.com/v23.0";
const WINDOW_MS = 24 * 3600_000 - 10 * 60_000;
const TEMPLATE_EVERY_MS = 6 * 3600_000;
const TEMPLATE = "seekers_updates";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

type Cfg = {
  enabled: boolean; phone_number_id: string | null; waba_id: string | null; to_phone: string | null; verify_token: string;
  template: string | null; template_lang: string; template_status: string | null; last_inbound: string | null;
  last_template_at: string | null; token: string | null; app_secret: string | null; cron_key: string | null; pending: number;
};
type GraphResult = { ok: boolean; code?: number; error?: string; data?: Record<string, unknown> };

async function config(): Promise<Cfg> {
  const { data, error } = await sb.rpc("wa_cloud_config");
  if (error || !data) throw new Error(`config: ${error?.message ?? "missing"}`);
  return data as Cfg;
}

const patch = (fields: Record<string, unknown>) => sb.from("wa_cloud").update(fields).eq("id", 1);
const ms = (iso: string | null) => (iso ? new Date(iso).getTime() : 0);
const digits = (s: unknown) => String(s ?? "").replace(/\D/g, "");

async function graph(cfg: Cfg, path: string, body?: unknown): Promise<GraphResult> {
  try {
    const r = await fetch(`${GRAPH}/${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok && !data.error) return { ok: true, data };
    const e = data.error ?? {};
    const detail = e.error_data?.details ? ` (${e.error_data.details})` : "";
    return { ok: false, code: e.code, error: `${e.code ?? r.status} ${e.message ?? r.statusText}${detail}`.slice(0, 280) };
  } catch (ex) {
    return { ok: false, error: `network: ${(ex as Error).message}`.slice(0, 280) };
  }
}

function hint(res: GraphResult): string {
  const c = res.code;
  const tip = c === 190 ? " → the access token expired or is wrong: make a permanent System User token and save it again."
    : c === 131030 ? " → your number isn't in the test number's allowed list: Meta app → WhatsApp → API Setup → To → add and verify it."
    : c === 131047 ? " → more than 24 hours since you messaged the business number."
    : c === 132001 ? " → the template isn't approved yet."
    : c === 10 || c === 200 ? " → the token is missing whatsapp_business_messaging / whatsapp_business_management permission."
    : "";
  return `${res.error ?? "error"}${tip}`;
}

const sendText = (cfg: Cfg, body: string, replyTo?: string) => graph(cfg, `${cfg.phone_number_id}/messages`, {
  messaging_product: "whatsapp", recipient_type: "individual", to: cfg.to_phone, type: "text",
  text: { body: body.slice(0, 4096), preview_url: true }, ...(replyTo ? { context: { message_id: replyTo } } : {}),
});

/** Our own template (made once with your WABA ID), else Meta's ready-made hello_world. */
async function template(cfg: Cfg): Promise<{ name: string; lang: string; params: boolean }> {
  if (cfg.waba_id) {
    let status = cfg.template_status;
    if (!cfg.template) {
      const made = await graph(cfg, `${cfg.waba_id}/message_templates`, {
        name: TEMPLATE, language: "en", category: "UTILITY",
        components: [
          { type: "BODY", text: "You have {{1}} new updates waiting in Seeker's Rest: job alerts and application status. Tap Show updates or reply OK to get them here.",
            example: { body_text: [["5"]] } },
          { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Show updates" }] },
        ],
      });
      status = made.ok ? String(made.data?.status ?? "PENDING") : "CHECK";
      await patch({ template: TEMPLATE, template_lang: "en", template_status: status });
      cfg.template = TEMPLATE;
    }
    if (status !== "APPROVED") {
      const got = await graph(cfg, `${cfg.waba_id}/message_templates?name=${TEMPLATE}&fields=name,status,language`);
      const row = ((got.data?.data as { name: string; status: string; language: string }[] | undefined) ?? []).find((t) => t.name === TEMPLATE);
      if (row) {
        status = row.status;
        await patch({ template_status: status, template_lang: row.language });
        cfg.template_lang = row.language;
      }
    }
    if (status === "APPROVED") return { name: cfg.template ?? TEMPLATE, lang: cfg.template_lang || "en", params: true };
  }
  return { name: "hello_world", lang: "en_US", params: false };
}

async function nudge(cfg: Cfg): Promise<string> {
  if (!cfg.pending) return "nothing waiting";
  if (Date.now() - ms(cfg.last_template_at) < TEMPLATE_EVERY_MS) return "window closed, nudge already sent";
  const t = await template(cfg);
  const res = await graph(cfg, `${cfg.phone_number_id}/messages`, {
    messaging_product: "whatsapp", to: cfg.to_phone, type: "template",
    template: { name: t.name, language: { code: t.lang },
      ...(t.params ? { components: [{ type: "body", parameters: [{ type: "text", text: String(cfg.pending) }] }] } : {}) },
  });
  await patch(res.ok ? { last_template_at: new Date().toISOString(), last_error: null, last_error_at: null }
                     : { last_error: `Template ${t.name}: ${hint(res)}`, last_error_at: new Date().toISOString() });
  return res.ok ? `sent template ${t.name}` : `template failed: ${res.error}`;
}

/** Send what's waiting: free text inside the 24-hour window, otherwise one template nudge. */
async function flush(): Promise<Record<string, unknown>> {
  const cfg = await config();
  if (!cfg.enabled || !cfg.token || !cfg.phone_number_id || !cfg.to_phone) return { skipped: "not set up" };
  if (Date.now() - ms(cfg.last_inbound) > WINDOW_MS) return { window: "closed", result: await nudge(cfg) };

  let sent = 0, failed = 0;
  const until = Date.now() + 40_000;
  while (Date.now() < until) {
    const { data: rows, error } = await sb.rpc("wa_cloud_claim", { p_limit: 10 });
    if (error) return { error: error.message };
    if (!rows?.length) break;
    for (let i = 0; i < rows.length; i++) {
      const res = await sendText(cfg, rows[i].body);
      if (res.ok) {
        await sb.rpc("wa_cloud_done", { p_id: rows[i].id });
        sent++;
        continue;
      }
      if (res.code === 131047) {  // window closed after all: put everything back, nudge instead
        for (const r of rows.slice(i)) await sb.rpc("wa_cloud_done", { p_id: r.id, p_release: true });
        await patch({ last_inbound: null });
        cfg.last_inbound = null;
        return { sent, window: "closed", result: await nudge({ ...cfg, pending: cfg.pending - sent }) };
      }
      failed++;
      await sb.rpc("wa_cloud_done", { p_id: rows[i].id, p_error: hint(res) });
      await patch({ last_error: hint(res), last_error_at: new Date().toISOString() });
      if (res.code === 190 || res.code === 131030 || res.code === 10 || res.code === 200) {  // nothing else will work either
        for (const r of rows.slice(i + 1)) await sb.rpc("wa_cloud_done", { p_id: r.id, p_release: true });
        return { sent, failed, error: res.error };
      }
    }
  }
  if (sent) await patch({ last_sent: new Date().toISOString(), last_error: null, last_error_at: null });
  return { sent, failed };
}

async function validSignature(secret: string | null, raw: string, header: string | null): Promise<boolean> {
  if (!secret || !header?.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const want = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  const got = header.slice(7).toLowerCase();
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

type Incoming = { id: string; from: string; type: string; text?: { body: string }; button?: { text: string };
  interactive?: { button_reply?: { title: string }; list_reply?: { title: string } } };

async function inbound(payload: { entry?: { changes?: { value?: Record<string, unknown> }[] }[] }) {
  const cfg = await config();
  if (!cfg.enabled || !cfg.token) return;
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      const meta = v.metadata as { phone_number_id?: string } | undefined;
      if (meta?.phone_number_id && cfg.phone_number_id && meta.phone_number_id !== cfg.phone_number_id) continue;
      for (const st of (v.statuses as { status: string; errors?: { code: number; title?: string; message?: string; error_data?: { details?: string } }[] }[] | undefined) ?? []) {
        if (st.status !== "failed" || !st.errors?.length) continue;
        const e = st.errors[0];
        const res: GraphResult = { ok: false, code: e.code, error: `${e.code} ${e.title ?? e.message ?? ""}${e.error_data?.details ? ` (${e.error_data.details})` : ""}` };
        await patch({ last_error: `Delivery failed: ${hint(res)}`, last_error_at: new Date().toISOString(),
          ...(e.code === 131047 ? { last_inbound: null } : {}) });
      }
      for (const m of (v.messages as Incoming[] | undefined) ?? []) {
        if (digits(m.from) !== digits(cfg.to_phone)) continue;  // only you can run commands
        cfg.last_inbound = new Date().toISOString();
        await patch({ last_inbound: cfg.last_inbound, webhook_seen: cfg.last_inbound });
        await graph(cfg, `${cfg.phone_number_id}/messages`, { messaging_product: "whatsapp", status: "read", message_id: m.id });
        const text = (m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "").trim();
        if (!text) continue;
        if (cfg.pending > 0 && /^(ok|okay|k|show|show updates|send|yes|hi|hello|hey|start)\W*$/i.test(text)) continue;  // just opens the window
        const { data: reply, error } = await sb.rpc("_wa_command_core", { p_text: text, p_msg_id: m.id });
        if (error) {
          await sendText(cfg, "⚠️ Couldn't do that right now. Try again in a minute.", m.id);
          await patch({ last_error: `Command failed: ${error.message}`, last_error_at: new Date().toISOString() });
        } else if (reply) {
          await sendText(cfg, String(reply), m.id);
        }
      }
    }
  }
  await flush();
}

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  try {
    if (req.method === "GET") {
      const cfg = await config();
      if (url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === cfg.verify_token) {
        await patch({ webhook_seen: new Date().toISOString() });
        return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
      }
      return new Response("forbidden", { status: 403 });
    }
    if (req.method !== "POST") return new Response("method not allowed", { status: 405 });

    const cronKey = req.headers.get("x-cron-key");
    if (cronKey) {
      const cfg = await config();
      if (!cfg.cron_key || cronKey !== cfg.cron_key) return new Response("unauthorized", { status: 401 });
      return Response.json(await flush());
    }

    const raw = await req.text();
    const cfg = await config();
    if (!(await validSignature(cfg.app_secret, raw, req.headers.get("x-hub-signature-256")))) {
      return new Response("bad signature", { status: 401 });
    }
    const work = inbound(JSON.parse(raw)).catch(async (ex) => {
      await patch({ last_error: `Webhook: ${(ex as Error).message}`.slice(0, 280), last_error_at: new Date().toISOString() });
    });
    if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work);  // answer Meta at once, work in the background
    else await work;
    return new Response("ok", { status: 200 });
  } catch (ex) {
    return Response.json({ error: (ex as Error).message }, { status: 500 });
  }
});
