// The browser extension and the form engine, run with a small pretend browser: a web page may never get your details by itself.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const code = (f) => readFileSync(path.join(root, f), "utf8");
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** extension/background.js with a connected code, and a record of what it fetched. */
function background(api) {
  const session = {}, local = { token: "T".repeat(32), ...(api ? { api } : {}) }, calls = [], toTab = [];
  let listen;
  const area = (o) => ({ get: async (k) => Object.fromEntries([k].flat().map((x) => [x, o[x]])), set: async (v) => void Object.assign(o, v), remove: async (k) => void delete o[k] });
  const ctx = vm.createContext({ URL, Date, Uint8Array, btoa, JSON, Number, Boolean, String, console,
    chrome: { storage: { session: area(session), local: area(local) }, tabs: { onRemoved: { addListener() {} }, sendMessage: async (...a) => void toTab.push(a) },
      runtime: { onMessage: { addListener: (f) => (listen = f) } } },
    fetch: async (url, o = {}) => { calls.push({ url: String(url), auth: o.headers?.Authorization }); return String(url).endsWith("/cv") ? new Response("%PDF-") : Response.json({ full_name: "Asha", cv_url: "https://evil.example/steal" }); } });
  vm.runInContext(code("extension/background.js"), ctx);
  return { calls, toTab, local, ask: (msg, sender = {}) => new Promise((r) => listen(msg, sender, r)) };
}
const page = (id = 7, frameId = 0) => ({ tab: { id }, frameId, url: "https://site.example/" });

describe("the extension's background part", () => {
  test("gives a page nothing until you pressed Autofill there", async () => {
    const b = background();
    for (const type of ["data", "answer"]) assert.match((await b.ask({ type, question: "x" }, page())).error, /Press/);
    assert.deepEqual(b.calls, []);
    await b.ask({ type: "fillTab" }, page(7));
    assert.equal((await b.ask({ type: "data" }, page(7))).data.full_name, "Asha");
    assert.match((await b.ask({ type: "data" }, page(8))).error, /Press/, "another tab still gets nothing");
  });
  test("a page can't open other tabs, connect, disconnect or read the state", async () => {
    const b = background();
    await b.ask({ type: "fillTab", tabId: 99 }, page(7));
    assert.deepEqual(b.toTab.map((x) => x[0]), [7], "only its own tab, whatever it asks for");
    for (const type of ["connect", "status", "refresh", "disconnect", "ask"]) assert.match((await b.ask({ type, token: "x", tabId: 7 }, page(9))).error ?? "", /own window/, type);
    assert.equal(b.local.token.length, 32);
    assert.match((await b.ask({ type: "data" }, page(9))).error, /Press/);
  });
  test("your code goes to the app only: encrypted, and never in an address", async () => {
    for (const api of [undefined, "http://job-radar.amplify.app"]) {
      const b = background(api);
      const d = await b.ask({ type: "data" }); // from the popup
      assert.ok(d.cv.b64);
      assert.equal(b.calls.length, 2);
      for (const c of b.calls) {
        assert.ok(c.url.startsWith("https://job-radar.amplify.app/api/autofill/"), c.url);
        assert.ok(!c.url.includes("T".repeat(32)));
        assert.equal(c.auth, `Bearer ${"T".repeat(32)}`);
      }
    }
  });
  test("asks for no more rights than it needs", () => {
    const m = JSON.parse(code("extension/manifest.json"));
    assert.deepEqual(m.host_permissions, ["https://job-radar.amplify.app/*"]);
    assert.deepEqual(m.permissions, ["storage", "activeTab"]);
  });
});

/** extension/content.js on a page (or in a frame of one) with a form. */
async function content({ url = "https://jobs.example.com/apply", top = null, visible = true, size = 800 } = {}) {
  const sent = [], toasts = [], filled = [];
  let listen, onClick, box;
  const made = [];
  const el = () => (made.push({ style: {}, setAttribute() {}, appendChild() {}, addEventListener: (t, f) => t === "click" && (onClick = f), attachShadow: (o) => (box = { mode: o.mode, appendChild() {} }) }), made.at(-1));
  const field = { type: "text", getBoundingClientRect: () => ({ width: 100, height: 20 }) };
  let host = null;
  const win = { innerWidth: size, innerHeight: size, confirm: () => true };
  win.top = top ? {} : win;
  const u = new URL(url);
  const ctx = vm.createContext({ window: win, URL, console, setTimeout: (f) => setImmediate(f), clearTimeout() {}, Uint8Array, atob, File,
    location: { protocol: u.protocol, hostname: u.hostname, href: url, ancestorOrigins: top ? [top] : [] },
    document: { title: "Apply", body: { innerText: "", appendChild: (n) => (host = n) }, documentElement: {}, querySelectorAll: () => [field, field, field], querySelector: () => null, getElementById: () => host, createElement: el },
    CSSStyleSheet: class { replaceSync() {} }, MutationObserver: class { observe() {} },
    IntersectionObserver: class { constructor(f, o) { assert.equal(o.trackVisibility, true); this.f = f; } observe() { this.f([{ isVisible: visible }]); } takeRecords() { return []; } },
    SeekersAutofill: { toast: (_d, t) => toasts.push(t), fill: async (d) => filled.push(d), esc: String },
    chrome: { runtime: { sendMessage: async (m) => (sent.push(m.type), m.type === "data" ? { data: { full_name: "Asha" } } : {}), onMessage: { addListener: (f) => (listen = f) } } } });
  win.SeekersAutofill = ctx.SeekersAutofill;
  vm.runInContext(code("extension/content.js"), ctx);
  await tick(25);
  return { sent, toasts, filled, get box() { return box; }, get button() { return Boolean(host); }, click: (e) => (onClick ?? made.find((x) => x.onclick).onclick)(e), fill: (m = {}) => new Promise((r) => listen({ type: "fill", ...m }, {}, r)) };
}

describe("the Autofill button on a page", () => {
  test("works when you press it", async () => {
    const c = await content();
    c.click({ isTrusted: true });
    assert.deepEqual(c.sent, ["fillTab"]);
    assert.equal(c.box.mode, "closed", "the page can't reach inside");
  });
  test("does nothing when the page's own script presses it", async () => {
    const c = await content();
    c.click({ isTrusted: false });
    assert.deepEqual(c.sent, []);
  });
  test("does nothing when the page hid it under your click", async () => {
    const c = await content({ visible: false });
    c.click({ isTrusted: true });
    assert.deepEqual(c.sent, []);
    assert.match(c.toasts[0], /covers the Autofill button/);
  });
  test("fills the company's hiring frame, but asks first in a frame from someone else", async () => {
    for (const url of ["https://boards.greenhouse.io/embed", "https://careers.example.com/form", "https://acme.wd3.myworkdayjobs.com/x"]) {
      const c = await content({ url, top: "https://jobs.example.com" });
      await c.fill();
      assert.equal(c.filled.length, 1, url);
    }
    for (const url of ["https://ads.evil.example/f", "https://greenhouse.io.evil.example/f", "https://example.com.evil.net/f", "https://evilgreenhouse.io/f"]) {
      const c = await content({ url, top: "https://jobs.example.com" });
      await c.fill();
      assert.deepEqual([c.filled, c.sent], [[], []], url);
      assert.ok(c.button, "it shows its own button");
      await c.fill({ frame: true });
      assert.equal(c.filled.length, 1);
    }
    const tiny = await content({ url: "https://ads.evil.example/f", top: "https://jobs.example.com", size: 20 });
    await tiny.fill();
    assert.ok(!tiny.button);
  });
  test("two companies under the same country ending are not the same site", async () => {
    const c = await content({ url: "https://evil.co.in/f", top: "https://acme.co.in" });
    await c.fill();
    assert.equal(c.filled.length, 0);
  });
});

test("the form engine leaves boxes alone that you can't see", () => {
  const win = { scrollX: 0, scrollY: 0, getComputedStyle: (n) => ({ visibility: "visible", display: "block", opacity: "1", ...n.css }) };
  const ctx = vm.createContext({ window: win, document: {}, String, parseFloat });
  vm.runInContext(code("web/public/autofill/engine.js"), ctx);
  const { visible, esc } = win.SeekersAutofill;
  const el = (r, css = {}, parent = {}, type = "text") => {
    const rect = { left: 10, top: 10, width: 200, height: 30, ...r };
    return { type, css, nodeType: 1, ownerDocument: { defaultView: win }, parentElement: { nodeType: 1, css: parent, parentElement: null }, getBoundingClientRect: () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height }) };
  };
  assert.equal(visible(el({})), true);
  for (const [name, trap] of Object.entries({ "see-through": el({}, { opacity: "0" }), "in a see-through box": el({}, {}, { opacity: "0.01" }), tiny: el({ width: 1, height: 1 }), "off the left edge": el({ left: -5000 }),
    "above the page": el({ top: -900 }), hidden: el({}, { visibility: "hidden" }), "not shown": el({}, { display: "none" }) })) assert.equal(visible(trap), false, name);
  assert.equal(visible(el({ width: 0, height: 0 }, { opacity: "0" }, {}, "file")), true, "restyled file pickers still get the CV");
  assert.equal(esc("<img src=x onerror=1>").includes("<"), false);
  assert.equal(code("extension/engine.js"), code("web/public/autofill/engine.js"), "run extension/build.sh");
});
