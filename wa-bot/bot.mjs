// Seeker’s Rest WhatsApp bot. Runs on your spare phone (Termux) as a linked device of the spare number's WhatsApp,
// pulls queued job alerts from Supabase every few seconds and sends them to your main number.
// Setup: Settings → WhatsApp phone bot in the app gives you the one command to paste into Termux.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import makeWASocket, { Browsers, BufferJSON, DisconnectReason, fetchLatestBaileysVersion, initAuthCreds, makeCacheableSignalKeyStore, proto, useMultiFileAuthState } from "@whiskeysockets/baileys";
import pino from "pino";

const DIR = dirname(fileURLToPath(import.meta.url));
const AUTH = join(DIR, "auth");
const VERSION = "wa-bot 1.5";
const POLL_MS = 15_000;
const DRY = process.env.WA_BOT_DRY === "1"; // test mode: no WhatsApp, prints messages instead

const env = Object.fromEntries(
  (existsSync(join(DIR, ".env")) ? readFileSync(join(DIR, ".env"), "utf8") : "").split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
const cfg = (k) => process.env[k] || env[k] || "";
const digits = (s) => String(s || "").replace(/\D/g, "");
const SUPABASE_URL = cfg("SUPABASE_URL").replace(/\/$/, "");
const SUPABASE_KEY = cfg("SUPABASE_KEY");
const BOT_KEY = cfg("BOT_KEY");
const BOT_PHONE = digits(cfg("BOT_PHONE"));
const TO_PHONE = digits(cfg("TO_PHONE"));
const ON_RENDER = process.env.RENDER === "true"; // set by Render on every service
const BOT_NAME = (cfg("BOT_NAME") || (ON_RENDER ? "render" : "phone")).slice(0, 30); // bots share the work safely
// Render's free plan wipes the disk on restart: keep the WhatsApp login in the database (default on Render)
const DB_AUTH = cfg("AUTH_STORE") === "db" || (ON_RENDER && cfg("AUTH_STORE") !== "file");

for (const [k, v] of Object.entries({ SUPABASE_URL, SUPABASE_KEY, BOT_KEY, BOT_PHONE, TO_PHONE })) {
  if (!v) { console.error(`Missing ${k} in ${join(DIR, ".env")}. Run the setup command from Settings again.`); process.exit(1); }
}

const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);

// One bot at a time: two copies on the same WhatsApp link keep kicking each other off.
const LOCK = join(DIR, "bot.pid");
try {
  const pid = Number(readFileSync(LOCK, "utf8"));
  if (pid && pid !== process.pid && readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("bot.mjs")) {
    console.log(`The bot is already running (pid ${pid}). Nothing to do.`);
    process.exit(3);
  }
} catch { /* no lock, or that process is gone */ }
writeFileSync(LOCK, String(process.pid));
let sock = null, connected = DRY, state = DRY ? "connected" : "starting", detail = "", busy = false, pairing = false, toJid = `${TO_PHONE}@s.whatsapp.net`;

async function rpc(fn, args) {
  const headers = { apikey: SUPABASE_KEY, "Content-Type": "application/json" };
  if (SUPABASE_KEY.startsWith("eyJ")) headers.Authorization = `Bearer ${SUPABASE_KEY}`; // legacy anon key
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: "POST", headers, body: JSON.stringify(args), signal: AbortSignal.timeout(20_000) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${fn}: HTTP ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

async function send(text) {
  if (DRY) { log(`[dry run] to +${TO_PHONE}:\n${text}`); return; }
  await sock.sendMessage(toJid, { text });
}

/** Heartbeat + fetch queued messages; sends only while linked. */
async function poll() {
  if (busy) return;
  busy = true;
  try {
    const rows = await rpc("wa_pull", { p_key: BOT_KEY, p_state: state, p_detail: detail || null, p_version: VERSION, p_bot: BOT_NAME });
    if (connected) {
      for (const m of rows || []) {
        let err = null;
        try { await send(m.body); log(`Sent alert #${m.id}`); }
        catch (e) { err = String(e?.message || e).slice(0, 300); log(`Couldn't send #${m.id}: ${err}`); }
        await rpc("wa_done", { p_key: BOT_KEY, p_id: m.id, p_error: err });
        await new Promise((res) => setTimeout(res, 2000 + Math.random() * 3000)); // human-ish pace
      }
    }
  } catch (e) {
    const msg = String(e?.message || e);
    log(`Server: ${msg}`);
    if (msg.includes("invalid bot key")) log("This bot key was replaced or removed. Copy the new command from Settings → WhatsApp phone bot.");
  } finally {
    busy = false;
  }
}

/** WhatsApp login stored in Supabase (wa_auth), same shape as Baileys' file store. */
async function useDbAuthState() {
  const read = async (keys) => {
    const out = {};
    for (let i = 0; i < keys.length; i += 200) {
      for (const r of (await rpc("wa_auth_get", { p_key: BOT_KEY, p_bot: BOT_NAME, p_ids: keys.slice(i, i + 200) })) || []) {
        out[r.key] = JSON.parse(r.value, BufferJSON.reviver);
      }
    }
    return out;
  };
  const write = (items) => rpc("wa_auth_set", { p_key: BOT_KEY, p_bot: BOT_NAME, p_items: items });
  const creds = (await read(["creds"])).creds || initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const found = await read(ids.map((id) => `${type}-${id}`));
          const data = {};
          for (const id of ids) {
            let v = found[`${type}-${id}`];
            if (type === "app-state-sync-key" && v) v = proto.Message.AppStateSyncKeyData.fromObject(v);
            if (v !== null && v !== undefined) data[id] = v;
          }
          return data;
        },
        set: async (data) => {
          const items = {};
          for (const type in data) for (const id in data[type]) {
            const v = data[type][id];
            items[`${type}-${id}`] = v ? JSON.stringify(v, BufferJSON.replacer) : null;
          }
          if (Object.keys(items).length) await write(items);
        },
      },
    },
    saveCreds: () => write({ creds: JSON.stringify(creds, BufferJSON.replacer) }),
    clear: () => rpc("wa_auth_clear", { p_key: BOT_KEY, p_bot: BOT_NAME }),
  };
}

// Render (and similar hosts) need a web port; the database visits /health every 10 minutes to keep it awake.
if (process.env.PORT) {
  createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, bot: BOT_NAME, state, version: VERSION }));
  }).listen(Number(process.env.PORT), () => log(`Health check on port ${process.env.PORT}`));
  const url = process.env.RENDER_EXTERNAL_URL;
  if (url) rpc("wa_ping_url", { p_key: BOT_KEY, p_url: url }).catch((e) => log(`Couldn't save the wake-up URL: ${e.message}`));
}

let authStore = null;
let pairedAt = 0;

async function connect() {
  authStore = DB_AUTH ? await useDbAuthState() : null;
  const { state: auth, saveCreds } = authStore || await useMultiFileAuthState(AUTH);
  let version;
  try { ({ version } = await fetchLatestBaileysVersion()); } catch { /* use the library's default */ }
  sock = makeWASocket({
    auth: DB_AUTH ? { creds: auth.creds, keys: makeCacheableSignalKeyStore(auth.keys, pino({ level: "silent" })) } : auth,
    version, logger: pino({ level: "silent" }), browser: Browsers.ubuntu("Chrome"),
    markOnlineOnConnect: false, syncFullHistory: false, shouldSyncHistoryMessage: () => false,
  });
  sock.ev.on("creds.update", saveCreds);
  // Your replies are commands: "apply 2", "skip 3", "more", "status", "pause", "help"...
  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    if (type !== "notify") return;
    for (const m of messages) {
      if (m.key?.fromMe || !m.message) continue;
      const ids = [m.key.remoteJid, m.key.remoteJidAlt, m.key.senderPn, m.key.participant, m.key.participantAlt]
        .filter(Boolean).map((j) => String(j).split("@")[0].split(":")[0]);
      const fromMine = ids.includes(TO_PHONE) || m.key.remoteJid === toJid;
      const text = (m.message.conversation || m.message.extendedTextMessage?.text || "").trim();
      if (!fromMine || !text || text.length > 300) continue;
      try {
        const reply = await rpc("wa_command", { p_key: BOT_KEY, p_text: text, p_msg_id: m.key.id || null });
        if (reply) await sock.sendMessage(m.key.remoteJid, { text: String(reply) }, { quoted: m });
        log(`Command "${text.slice(0, 40)}" answered`);
      } catch (e) {
        log(`Command failed: ${e?.message || e}`);
        try { await sock.sendMessage(m.key.remoteJid, { text: "⚠️ Couldn't do that right now. Try again in a minute." }, { quoted: m }); } catch {}
      }
    }
  });
  sock.ev.on("connection.update", async (u) => {
    if (u.qr && !auth.creds.registered && (!pairing || Date.now() - pairedAt > 180_000)) {
      pairing = true;
      pairedAt = Date.now();
      try {
        const code = await sock.requestPairingCode(BOT_PHONE);
        const pretty = code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
        state = "pairing"; detail = `Pairing code ${pretty}`;
        console.log(`\n  ┌──────────────────────────────┐\n  │  Pairing code:  ${pretty.padEnd(13)}│\n  └──────────────────────────────┘`);
        console.log("  On THIS phone: WhatsApp → ⋮ → Linked devices → Link a device →");
        console.log("  'Link with phone number instead' → type the code above.\n");
        poll();
      } catch (e) {
        log(`Couldn't get a pairing code: ${e?.message || e}. Check BOT_PHONE (${BOT_PHONE}) is this phone's WhatsApp number.`);
      }
    }
    if (u.connection === "open") {
      connected = true; pairing = false; state = "connected"; detail = "";
      try {
        const [hit] = await sock.onWhatsApp(TO_PHONE);
        if (hit?.exists) toJid = hit.jid;
        else { detail = `+${TO_PHONE} isn't on WhatsApp`; log(`Warning: ${detail}. Check TO_PHONE in .env.`); }
      } catch { /* keep the default address */ }
      log(`Connected ✅  Job alerts will go to +${TO_PHONE}. Keep Termux running.`);
      poll();
    }
    if (u.connection === "close") {
      connected = false;
      const code = u.lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        state = "logged_out"; detail = "Unlinked from WhatsApp: start the bot again to pair";
        await poll();
        if (DB_AUTH) {  // cloud host: forget the login and offer a new pairing code (at most every 3 minutes)
          await authStore?.clear().catch(() => {});
          log("Unlinked from WhatsApp: a new pairing code will appear (also in the app).");
          pairing = false;
          setTimeout(() => connect().catch((e) => log(`Reconnect failed: ${e?.message || e}`)), 15_000);
          return;
        }
        rmSync(AUTH, { recursive: true, force: true });
        writeFileSync(join(DIR, "UNLINKED"), new Date().toISOString()); // the service waits instead of re-pairing in a loop
        log("This device was unlinked from WhatsApp. Run: bash ~/seekers-rest-bot/run.sh to pair again.");
        process.exit(2); // run.sh stops instead of looping
      }
      state = "reconnecting"; detail = `Connection closed (${code ?? "network"})`;
      log(`${detail}, reconnecting…`);
      setTimeout(() => connect().catch((e) => log(`Reconnect failed: ${e?.message || e}`)), code === DisconnectReason.restartRequired ? 500 : 5000);
    }
  });
}

process.on("unhandledRejection", (e) => log(`Error: ${e?.message || e}`));
log(`Seeker’s Rest WhatsApp bot (${VERSION}, ${BOT_NAME}, login stored ${DB_AUTH ? "in the database" : "on disk"}) starting${DRY ? " in dry-run mode" : ""}…`);
if (!DRY) await connect();
await poll();
setInterval(poll, POLL_MS);
