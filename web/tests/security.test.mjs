// The website as an attacker meets it: the built app runs against an invented backend and every rule is tried from outside.
//   npm run build (with AMPLIFY_BACKEND_URL=http://127.0.0.1:4801 AMPLIFY_BACKEND_PUBLISHABLE_KEY=test), then: npm test
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { CODES, JOB, OWNER, STRANGER, start } from "./backend.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), web = path.join(here, "..");
const BACKEND_PORT = 4801, PORT = 4802, APP = `http://127.0.0.1:${PORT}`; // the address is fixed at build time
let backend, relay, app;

const session = (s) => ({ cookie: `amplifygen3.session_token=${s}` });
const owner = session(OWNER);
const same = { "sec-fetch-site": "same-origin", "content-type": "application/json" };
const call = (url, { method = "GET", headers = {}, body } = {}) => fetch(APP + url, { method, headers, redirect: "manual",
  body: body === undefined || typeof body === "string" || body instanceof FormData ? body : JSON.stringify(body) });
const post = (url, body, headers = { ...owner, ...same }) => call(url, { method: "POST", headers, body });
const mails = () => backend.state.log.filter((x) => x.kind === "mail");
const writes = () => backend.state.log.filter((x) => x.kind === "db" && !/^(GET|HEAD)$/.test(x.method) && !/rpc/.test(x.path));

before(async () => {
  backend = await start();
  relay = http.createServer((q, s) => { // the port the app was built with -> the invented backend
    const p = http.request(backend.url + q.url, { method: q.method, headers: q.headers }, (r) => { s.writeHead(r.statusCode, r.headers); r.pipe(s); });
    q.pipe(p);
  });
  await new Promise((r) => relay.listen(BACKEND_PORT, "127.0.0.1", r));
  app = spawn(process.execPath, [path.join(web, "node_modules/next/dist/bin/next"), "start", "-p", String(PORT), "-H", "127.0.0.1"], { cwd: web, stdio: ["ignore", "pipe", "pipe"],
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", NODE_OPTIONS: `--require ${path.join(here, "hooks.cjs")}`, TEST_LOG_URL: `${backend.url}/__log`,
      AMPLIFY_BACKEND_URL: `http://127.0.0.1:${BACKEND_PORT}`, AMPLIFY_BACKEND_PUBLISHABLE_KEY: "test", AWS_REGION: "ap-south-1", AWS_ACCESS_KEY_ID: "test", AWS_SECRET_ACCESS_KEY: "test",
      AWS_ENDPOINT_URL_S3: `${backend.url}`, AWS_S3_FORCE_PATH_STYLE: "true", BUCKET_NAME: "cv-bucket", BUCKET_REGION: "ap-south-1", GMAIL_USER: "owner@example.com", GMAIL_APP_PASSWORD: "test", GROQ_API_KEY: "test" } });
  let out = "";
  app.stdout.on("data", (d) => (out += d)); app.stderr.on("data", (d) => (out += d));
  for (let i = 0; i < 120; i++) {
    if (await fetch(APP + "/login").then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`the app didn't start:\n${out.slice(-3000)}`);
});
after(() => { app?.kill(); relay?.close(); relay?.closeAllConnections(); backend?.close(); });
beforeEach(() => backend.reset());

function routes(dir = path.join(web, "src/app/api"), at = "/api") {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? routes(path.join(dir, e.name), `${at}/${e.name}`)
    : e.name === "route.ts" ? [...readFileSync(path.join(dir, e.name), "utf8").matchAll(/export (?:async function|const) (GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => [m[1], at]) : []);
}
// answered without a login on purpose: each has its own key (tested below)
const OPEN = new Set(["POST /api/telegram", "GET /api/autofill/data", "GET /api/autofill/cv", "POST /api/autofill/answer", "POST /api/autofill/applied"]);

describe("who gets in", () => {
  test("every API route refuses visitors and other accounts, new routes included", async () => {
    const all = routes().filter(([m, r]) => !OPEN.has(`${m} ${r}`));
    assert.ok(all.length >= 18, `only ${all.length} routes found`);
    for (const [method, route] of all) for (const [who, headers, code] of [["a visitor", {}, 401], ["a made-up session", session("nonsense"), 401], ["another account", session(STRANGER), 403]]) {
      const r = await call(route, { method, headers: { ...headers, ...same }, body: method === "GET" ? undefined : { jobId: JOB, job_id: JOB, kind: "cv", to: "a@b.co", subject: "x", body: "x" } });
      if (route === "/api/apply/request") assert.equal((await r.json()).ok, false, `${who} ${route}`); // answers the phone notification in words
      else assert.equal(r.status, code, `${who} ${method} ${route}`);
    }
    assert.deepEqual([writes(), mails(), backend.state.files], [[], [], []]);
  });

  test("pages send visitors to the login page and show nothing", async () => {
    for (const p of ["/", "/jobs", `/jobs/${JOB}`, "/tracker", "/profile", "/settings", "/usage", "/notifications", "/insights", `/cv/${JOB}`, "/login/../profile", "/%70rofile"]) {
      for (const headers of [{}, { "x-middleware-subrequest": "proxy:proxy:proxy:proxy:proxy" }, { "x-middleware-subrequest": "src/proxy:src/proxy:src/proxy:src/proxy:src/proxy" }]) {
        const r = await call(p, { headers });
        assert.ok(r.status >= 300 && r.status < 400 && /\/login/.test(r.headers.get("location") ?? "") || p.includes("..") && r.status < 400, `${p} ${r.status}`);
        assert.doesNotMatch(await r.text(), /Asha|9000000000/);
      }
      const r = await call(p, { headers: session(STRANGER) }), text = await r.text();
      assert.doesNotMatch(text, /Asha|9000000000/, `another account sees ${p}`);
    }
  });

  test("the owner gets in", async () => {
    const r = await call(`/jobs/${JOB}`, { headers: owner });
    assert.equal(r.status, 200);
    assert.match(await r.text(), /Engineer/);
  });

  test("Google's answer comes in at / and reaches the login page, and nothing else rides along", async () => {
    const at = async (p, headers = {}) => { const r = await call(p, { headers }), u = new URL(r.headers.get("location"), APP); assert.equal(r.status, 307, p); assert.equal(u.origin.replace("localhost", "127.0.0.1"), APP, p); return u.pathname + u.search; };
    const answer = "amplifygen3_mode=token&amplifygen3_return=L2pvYnM&amplifygen3_resume=one-time";
    for (const headers of [{}, session("an-old-one"), owner]) { // an old session cookie may still be there
      const u = new URL(await at(`/?next=https://evil.example&${answer}&x=1`, headers), APP);
      assert.equal(u.pathname, "/login");
      assert.deepEqual(Object.fromEntries(u.searchParams), { amplifygen3_mode: "token", amplifygen3_return: "L2pvYnM", amplifygen3_resume: "one-time" });
    }
    assert.equal(await at("/?error=access_denied&next=//evil.example"), "/login?error=access_denied");
    assert.equal(await at(`/jobs?${answer}`), "/login"); // only the first page is Google's way in
    const page = async (q) => (await (await call(`/login${q}`)).text()).replace(/<script[\s\S]*?<\/script>/g, "");
    assert.match(await page(""), /Continue with Google/);
    assert.doesNotMatch(await page(""), /<input|type="password"|Forgot/); // Google is the only way in
    assert.equal(await at("/reset-password?token=x"), "/login");
    assert.match(await page(`?${answer}`), /Signing you in/);
    assert.match(await page("?error=access_denied"), /was cancelled/);
    for (const odd of ["constructor", "__proto__", "<b>hi</b>"]) assert.match(await page(`?error=${encodeURIComponent(odd)}`), /Sign-in failed\. Try again\./, odd);
  });

  test("while the list of who may come in can't be read, nobody gets in and nobody is called a stranger", async () => {
    backend.state.asleep = true;
    assert.equal((await call("/api/scan", { headers: owner })).status, 503);
    const r = await call("/", { headers: owner }), text = (r.headers.get("location") ?? "") + await r.text();
    assert.match(text, /\/login\?error=busy/);
    assert.doesNotMatch(text, /not-owner|Asha|9000000000/);
  });

  test("the sign-in settings hold no secret and keep sign-up closed", () => {
    const { config, error } = ts.parseConfigFileTextToJson("amplify.jsonc", readFileSync(path.join(web, "amplify.jsonc"), "utf8"));
    assert.equal(error, undefined);
    const all = [config.backend?.auth, ...Object.values(config.env ?? {}).map((e) => e.backend?.auth)].filter(Boolean); // a block for one environment replaces the general one whole
    assert.ok(all.length);
    assert.deepEqual([config.backend.auth.emailAndPassword, Object.keys(config.backend.auth.socialProviders)], [{ enabled: false }, ["google"]], "the live site: Google only");
    for (const auth of all) {
      if (auth.emailAndPassword.enabled) assert.equal(auth.emailAndPassword.disableSignUp, true);
      for (const [name, p] of Object.entries(auth.socialProviders ?? {})) {
        assert.match(p.clientSecret, /^\$\{env:[A-Z_]+\}$/, `${name}: only the name of the secret, never the secret`);
        if (name === "google") assert.match(p.clientId, /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/);
        assert.equal(auth.account?.accountLinking?.enabled, true, "otherwise the owner's own address is refused");
        assert.equal(auth.account.accountLinking.trustedProviders, undefined, "link only an address that Google says is verified");
      }
    }
  });
});

describe("other websites", () => {
  test("can't press the app's buttons through your browser", async () => {
    for (const from of [{ "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { origin: "https://evil.example" }, { origin: "null" }]) {
      for (const [method, route] of routes().filter(([m, r]) => m !== "GET" && !OPEN.has(`${m} ${r}`))) {
        const r = await call(route, { method, headers: { ...owner, ...from, "content-type": "text/plain" }, body: JSON.stringify({ jobId: JOB, job_id: JOB, to: "a@b.co", subject: "x", body: "x" }) });
        assert.equal(r.status, 403, `${JSON.stringify(from)} ${method} ${route}`);
      }
    }
    assert.deepEqual([writes(), mails()], [[], []]);
  });

  test("can't frame it, guess at its files or read its answers", async () => {
    for (const p of ["/login", `/jobs/${JOB}`, "/api/scan"]) {
      const h = (await call(p, { headers: owner })).headers;
      assert.equal(h.get("x-frame-options"), "DENY", p);
      assert.match(h.get("content-security-policy") ?? "", /frame-ancestors 'none'/, p);
      assert.equal(h.get("x-content-type-options"), "nosniff", p);
      assert.match(h.get("strict-transport-security") ?? "", /max-age=\d{8}/, p);
      assert.ok(h.get("referrer-policy") && h.get("permissions-policy"), p);
      assert.equal(h.get("x-powered-by"), null, p);
      assert.equal(h.get("access-control-allow-origin"), null, p);
    }
    assert.match((await call("/api/scan", { headers: owner })).headers.get("cache-control"), /no-store/);
  });

  test("a script that slips into a page has no way to run", async () => {
    const seen = new Set();
    for (const p of ["/login", `/jobs/${JOB}`, "/", "/settings", "/profile"]) {
      const r = await call(p, { headers: owner }), html = await r.text(), csp = r.headers.get("content-security-policy");
      const nonce = csp.match(/script-src 'self' 'nonce-([A-Za-z0-9+/=]{20,})' 'strict-dynamic'/)?.[1];
      assert.ok(nonce, `${p}: ${csp}`);
      assert.ok(!seen.has(nonce), "a new nonce every time");
      seen.add(nonce);
      assert.doesNotMatch(csp.match(/script-src[^;]*/)[0], /unsafe/);
      for (const d of ["object-src 'none'", "base-uri 'none'", "form-action 'self'"]) assert.ok(csp.includes(d), d);
      const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
      assert.ok(scripts.length > 3, p);
      for (const s of scripts) assert.ok(s.includes(`nonce="${nonce}"`), `${p} would not start: ${s.slice(0, 160)}`); // the app's own scripts keep working
    }
  });

  test("a job posting can't carry a script or a script link into the page", async () => {
    const html = await (await call(`/jobs/${JOB}`, { headers: owner })).text();
    assert.doesNotMatch(html, /<img src=x|<script>alert/);
    assert.doesNotMatch(html, /href="javascript:/i);
  });

  test("short links only lead to sites we know", async () => {
    const to = async (c) => new URL((await call(`/s/${c}`)).headers.get("location"), APP).href;
    for (const c of ["evil01", "jslink", "lookal", "nothere", "a'or'1"]) assert.match(await to(c), new RegExp(`^http://(?:127\\.0\\.0\\.1|localhost):${PORT}/(?:login)?$`), c);
    assert.match(await to("goodwa"), /^https:\/\/wa\.me\//);
  });
});

describe("connection codes for the form filler", () => {
  const bearer = (c) => ({ authorization: `Bearer ${c}`, "content-type": "application/json" });
  test("work for 90 days, then stop everywhere", async () => {
    const tries = (c) => Promise.all([call("/api/autofill/data", { headers: bearer(c) }), call("/api/autofill/cv", { headers: bearer(c) }),
      post("/api/autofill/answer", { question: "Why us?" }, bearer(c)), post("/api/autofill/applied", { url: "https://acme.example/1", title: "x" }, bearer(c))]);
    assert.deepEqual((await tries(CODES.fresh)).map((r) => r.status), [200, 200, 200, 200]);
    for (const bad of [CODES.old, CODES.made_up, "", "' or 1=1 --", OWNER]) assert.deepEqual((await tries(bad)).map((r) => r.status), [401, 401, 401, 401], bad);
  });

  test("never travel in an address", async () => {
    const d = await (await call("/api/autofill/data", { headers: bearer(CODES.fresh) })).json();
    assert.equal(d.full_name, "Asha Example");
    assert.equal(d.cv_text, undefined);
    assert.ok(!JSON.stringify(d).includes(CODES.fresh), d.cv_url);
    for (const c of [CODES.fresh, CODES.old, CODES.made_up]) {
      const r = await call(`/api/autofill/cv?k=${c}`);
      assert.equal(r.status, 401);
      assert.equal(r.headers.get("access-control-allow-origin"), null); // so an old bookmark can't attach the error text as a CV
    }
  });

  test("bookmarks made before the change keep working until their 90 days are over", { skip: Date.now() > Date.UTC(2027, 2, 25) }, async () => {
    assert.equal((await call(`/api/autofill/cv?k=${CODES.before}`)).status, 200);
    const d = await (await call("/api/autofill/data", { headers: bearer(CODES.before) })).json();
    assert.match(d.cv_url, /\/api\/autofill\/cv\?k=/);
  });

  test("a phone bookmark's code can't fetch your details again later", async () => {
    assert.equal((await call("/api/autofill/data", { headers: bearer(CODES.phone) })).status, 401);
    assert.equal((await call("/api/autofill/cv", { headers: bearer(CODES.phone) })).status, 200);
  });

  test("a stolen code can't use up the AI or see how it works inside", async () => {
    backend.state.db.api_usage.push({ day: new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10), source: "autofill_ai", calls: 149 });
    assert.equal((await post("/api/autofill/answer", { question: "Why?" }, bearer(CODES.fresh))).status, 200);
    assert.equal((await post("/api/autofill/answer", { question: "Why?" }, bearer(CODES.fresh))).status, 429);
  });

  test("the owner can stop them all at once, nobody else can", async () => {
    assert.equal((await call("/api/autofill/token", { method: "DELETE", headers: { ...session(STRANGER), ...same } })).status, 403);
    assert.equal((await call("/api/autofill/token", { method: "DELETE", headers: bearer(CODES.fresh) })).status, 401);
    assert.equal(backend.state.db.autofill_tokens.length, 4);
    assert.deepEqual(await (await call("/api/autofill/token", { method: "DELETE", headers: { ...owner, ...same } })).json(), { ok: true, removed: 4 });
    assert.equal((await call("/api/autofill/data", { headers: bearer(CODES.fresh) })).status, 401);
    const made = await (await post("/api/autofill/token", { label: "phone" })).json();
    assert.match(made.token, /^[\w-]{32}$/);
    assert.ok(!JSON.stringify(backend.state.db.autofill_tokens).includes(made.token), "only its fingerprint is stored");
  });

  test("only web addresses can be saved as applied", async () => {
    for (const url of ["javascript:alert(1)", "data:text/html,x", "", null, { a: 1 }]) assert.equal((await post("/api/autofill/applied", { url }, bearer(CODES.fresh))).status, 400, String(url));
  });
});

describe("mail and files", () => {
  const mail = (o) => post("/api/apply/email", { jobId: JOB, to: "hr@acme.example", subject: "Application", body: "Hello", ...o });
  test("one application goes to one recruiter, with nothing slipped in", async () => {
    assert.equal((await mail({})).status, 200);
    assert.deepEqual(mails().map((m) => m.to), [["<hr@acme.example>"]]);
    assert.equal(backend.state.db.jobs[0].status, "applied");
    backend.reset();
    assert.equal((await mail({ subject: "Hi\r\nBcc: spy@evil.example\r\n\r\nother" })).status, 200);
    assert.equal(mails()[0].to.length, 1);
    assert.doesNotMatch(mails()[0].text, /^Bcc:/im);
  });

  test("bad recipients, jobs and texts send nothing", async () => {
    for (const o of [{ to: "a@b.co,c@d.co" }, { to: "a@b.co\nc@d.co" }, { to: "\"x\" <a@b.co>" }, { to: ["a@b.co", "c@d.co"] }, { to: "a@b" }, { to: "a@evil.example;c@d.co" }, { to: `${"a".repeat(65)}@b.co` },
      { jobId: "1" }, { jobId: { $ne: null } }, { jobId: "' or 1=1" }, { jobId: "99999999-2222-4333-8444-555555555555" }, { subject: "" }, { body: "" }, { body: "x".repeat(20_001) }]) {
      const r = await mail(o);
      assert.ok(r.status === 400 || r.status === 404, `${JSON.stringify(o).slice(0, 60)} ${r.status}`);
    }
    assert.deepEqual([mails(), writes()], [[], []]);
  });

  const upload = (content, name = "cv.pdf", type = "application/pdf") => {
    const f = new FormData();
    f.append("file", new File([content], name, { type }));
    return call("/api/profile/cv", { method: "POST", headers: { ...owner, "sec-fetch-site": "same-origin" }, body: f });
  };
  test("only a real PDF becomes the CV, under a safe name", async () => {
    for (const [content, name, type] of [["<html><script>alert(1)</script>", "cv.pdf"], ["MZ\u0090", "cv.pdf"], ["", "cv.pdf"], ["%PDF-1.7", "cv.html", "text/html"], ["%PDF-1.7" + "x".repeat(5 * 1024 * 1024), "big.pdf"]]) {
      const r = await upload(content, name, type);
      assert.ok([400, 413].includes(r.status), `${name} ${type} ${r.status}`);
    }
    assert.deepEqual(backend.state.files, []);
    await upload("%PDF-1.7 fine", "../../etc/My \"CV\"\u0007.pdf"); // the AI can't read this one, the file is saved before that
    assert.match(backend.state.files[0].key, /^\/cv-bucket\/cv-\d+\.pdf$/);
    assert.match(backend.state.db.profile[0].cv_file_name, /^[\w .-]+\.pdf$/);
  });
});

test("the chosen background is in the page from the start, renewed on opening, and nothing else gets in through its cookie", async () => {
  const open = (bg, headers = { "sec-fetch-dest": "document" }) => call("/login", { headers: { ...headers, cookie: `sr-bg=${bg}` } });
  for (const bg of ["black", "white", "clear"]) {
    const r = await open(bg);
    assert.match(await r.text(), new RegExp(`<html[^>]* data-bg="${bg}"`));
    assert.match(r.headers.get("set-cookie"), new RegExp(`^sr-bg=${bg}; Path=/; .*Max-Age=34560000`));
  }
  assert.equal((await open("white", {})).headers.get("set-cookie"), null); // not the page itself: an old answer can't undo a new choice
  const odd = await open("x%22%3E%3Cscript%3E");
  assert.match(await odd.text(), /<html[^>]* data-bg="black"/);
  assert.equal(odd.headers.get("set-cookie"), null);
});

test("odd requests get an answer, not a crash", async () => {
  for (const [method, route] of routes().filter(([m, r]) => m === "POST" && !/profile\/cv|push\/test|backfill|salary|skills|from-cv|\/scan$/.test(r))) {
    for (const body of ["null", "[]", "1", "\"x\"", "{", "{\"jobId\":{\"a\":1},\"messages\":\"x\",\"ids\":\"x\",\"kind\":\"constructor\"}", "{\"ids\":[\"x\"],\"jobId\":\"" + JOB + "\",\"kind\":\"__proto__\"}"]) {
      const r = await post(route, body, { ...owner, ...same, authorization: `Bearer ${CODES.fresh}` });
      assert.ok(r.status !== 500, `${method} ${route} ${body} ${r.status}`);
    }
  }
});
