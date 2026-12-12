// Seeker's Rest Autofill: talks to your Seeker's Rest app (your details, CV, AI answers, "mark applied").
const DEFAULT_API = "https://job-finder-phi-murex.vercel.app";
let cache = null; // { at, data, cv }

async function settings() {
  const s = await chrome.storage.local.get(["token", "api"]);
  return { token: s.token || "", api: (s.api || DEFAULT_API).replace(/\/$/, "") };
}

function toB64(buf) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function getData(force) {
  if (!force && cache && Date.now() - cache.at < 10 * 60 * 1000) return cache;
  const { token, api } = await settings();
  if (!token) return { error: "not_connected" };
  let r;
  try { r = await fetch(`${api}/api/autofill/data`, { headers: { Authorization: `Bearer ${token}` } }); }
  catch { return { error: "Can't reach Seeker’s Rest. Check your internet." }; }
  if (r.status === 401) return { error: "Your connection code isn't valid any more. Make a new one in Seeker’s Rest → Profile → Autofill." };
  if (!r.ok) return { error: `Seeker’s Rest answered ${r.status}.` };
  const data = await r.json();
  let cv = null;
  if (data.cv_url) {
    try {
      const c = await fetch(data.cv_url);
      if (c.ok) cv = { b64: toB64(await c.arrayBuffer()), name: data.cv_name || "CV.pdf" };
    } catch { /* fill without the CV */ }
  }
  cache = { at: Date.now(), data, cv };
  return cache;
}

async function post(path, body) {
  const { token, api } = await settings();
  const r = await fetch(`${api}${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return r.json().catch(() => ({ error: `HTTP ${r.status}` }));
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    if (msg.type === "data") return reply(await getData(msg.force));
    if (msg.type === "answer") return reply(await post("/api/autofill/answer", { question: msg.question, max: msg.max, page: msg.page }));
    if (msg.type === "applied") return reply(await post("/api/autofill/applied", msg.page || {}));
    if (msg.type === "fillTab") {
      const tabId = msg.tabId || sender.tab?.id;
      if (tabId) chrome.tabs.sendMessage(tabId, { type: "fill" }).catch(() => {});
      return reply({ ok: true });
    }
    if (msg.type === "connect") {
      await chrome.storage.local.set({ token: String(msg.token || "").trim() });
      cache = null;
      const d = await getData(true);
      if (d.error) await chrome.storage.local.remove("token");
      return reply(d.error ? { error: d.error } : { ok: true, name: d.data.full_name, cv: Boolean(d.cv) });
    }
    if (msg.type === "status") {
      const { token } = await settings();
      return reply({ connected: Boolean(token), name: cache?.data?.full_name || "", cv: Boolean(cache?.cv) });
    }
    if (msg.type === "refresh") { cache = null; const d = await getData(true); return reply(d.error ? { error: d.error } : { ok: true }); }
    if (msg.type === "disconnect") { cache = null; await chrome.storage.local.remove("token"); return reply({ ok: true }); }
    reply({});
  })();
  return true; // answer asynchronously
});
