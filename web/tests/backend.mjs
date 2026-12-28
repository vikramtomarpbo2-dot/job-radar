// A stand-in for the Amplify backend (sign-in service and Data API) and for S3, holding a few invented rows.
import http from "node:http";
import { createHash } from "node:crypto";

export const sha = (s) => createHash("sha256").update(s).digest("hex");
export const JOB = "11111111-2222-4333-8444-555555555555";
export const OWNER = "owner-session-token", STRANGER = "stranger-session-token";
const day = 86400e3, ago = (d) => new Date(Date.now() - d * day).toISOString();
export const CODES = { fresh: "fresh_code_AAAAAAAAAAAAAAAAAAAA", old: "old_code_BBBBBBBBBBBBBBBBBBBBBB", phone: "phone_code_CCCCCCCCCCCCCCCCCCCC", before: "before_EEEEEEEEEEEEEEEEEEEEEEEE", made_up: "made_up_DDDDDDDDDDDDDDDDDDDDDDD" };

export function rows() {
  return {
    allowed_users: [{ email: "owner@example.com" }],
    profile: [{ id: 1, full_name: "Asha Example", email: "owner@example.com", phone: "9000000000", cv_path: "cv-1.pdf", cv_file_name: "Asha.pdf", cv_text: "Engineer", skills: ["Excel"], autofill: { dob: "2001-01-01" } }],
    autofill_tokens: [
      { hash: sha(CODES.fresh), label: "browser", created_at: ago(-1.1) }, // later than 28 December 2026 on any day this runs
      { hash: sha(CODES.old), label: "browser", created_at: ago(91) },
      { hash: sha(CODES.phone), label: "phone", created_at: ago(1) },
      { hash: sha(CODES.before), label: "browser", created_at: "2026-12-26T00:00:00Z" }],
    jobs: [{ id: JOB, title: "Engineer", company: "Acme", url: "javascript:alert(document.domain)", emails: ["hr@acme.example"], phones: [], flags: [], status: "new", notes: "", description: "<img src=x onerror=alert(1)><script>alert(2)</script>", matched_skills: [], missing_skills: [], location: "Pune", country: "India", found_at: ago(1), source: "test", ai_score: 80 }],
    api_usage: [], outbox: [], settings: [{ id: 1, config: {}, apply_mode: "approve", notify_prefs: {} }],
  };
}

export async function start() {
  const state = { db: rows(), log: [], files: [], asleep: false };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x"), chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks), body = raw.toString("utf8");
    const send = (code, data, headers = {}) => { res.writeHead(code, { "content-type": "application/json", ...headers }); res.end(Buffer.isBuffer(data) ? data : JSON.stringify(data)); };
    if (url.pathname === "/__log") { state.log.push(JSON.parse(body)); return send(200, {}); }
    if (url.pathname.startsWith("/auth")) {
      const cookie = req.headers.cookie || "";
      const email = cookie.includes(OWNER) ? "owner@example.com" : cookie.includes(STRANGER) ? "stranger@example.com" : "";
      const user = email && { id: sha(email).slice(0, 12), email, name: email.split("@")[0], emailVerified: true, createdAt: ago(9), updatedAt: ago(9) };
      if (url.pathname.endsWith("/get-session")) return send(200, email ? { user, session: { id: "s", userId: user.id, token: "t", expiresAt: ago(-7) } } : null);
      const jwt = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
      if (url.pathname.endsWith("/token")) return email ? send(200, { token: `${jwt({ alg: "none" })}.${jwt({ sub: user.id, email, exp: Math.floor(Date.now() / 1000) + 900 })}.x` }) : send(401, {});
      return send(404, {});
    }
    if (req.headers["x-amz-content-sha256"] && url.pathname.startsWith("/cv-bucket")) {
      state.files.push({ method: req.method, key: url.pathname, size: raw.length });
      return req.method === "GET" ? send(200, Buffer.from("%PDF-1.7 test"), { "content-type": "application/pdf" }) : send(req.method === "DELETE" ? 204 : 200, Buffer.alloc(0));
    }
    // Data API (PostgREST): enough of it for the routes under test
    const path = url.pathname.split("/").filter(Boolean), table = path[path.length - 1];
    const signed = /AWS4-HMAC/.test(req.headers.authorization || "");
    state.log.push({ kind: "db", method: req.method, path: url.pathname, query: url.search, body, signed });
    if (!signed) return send(401, { message: "not signed" });
    if (state.asleep) return send(503, { code: "57P03", message: "the database system is starting up" });
    if (path.includes("rpc")) {
      const a = JSON.parse(body || "{}"), t = state.db.autofill_tokens.find((x) => x.hash === sha(a.p_token || "")), p = state.db.profile[0];
      if (table === "autofill_data") return t ? send(200, { ...p, cv_name: p.cv_file_name, cv_url: null }) : send(400, { message: "invalid autofill key" });
      if (table === "autofill_mark_applied") return t ? send(200, "added") : send(400, { message: "invalid autofill key" });
      if (table === "bump_usage") { for (const r of a.p_rows) { const u = state.db.api_usage.find((x) => x.source === r.source && x.day === r.day); if (u) u.calls += r.calls; else state.db.api_usage.push({ ...r }); } return send(200, null); }
      if (table === "short_url") return send(200, { evil01: "https://evil.example/x", jslink: "javascript:alert(1)", goodwa: "https://wa.me/919000000000?text=Hi", lookal: "https://wa.me.evil.example/" }[a.p_code] ?? null);
      return send(200, null);
    }
    let list = state.db[table] ?? [];
    for (const [k, v] of url.searchParams) {
      const m = v.match(/^(eq|neq|in|is)\.(.*)$/s);
      if (!m || ["select", "order", "limit", "offset", "on_conflict"].includes(k)) continue;
      const vals = m[1] === "in" ? m[2].slice(1, -1).split(",").map((x) => x.replace(/^"|"$/g, "")) : [m[2]];
      list = list.filter((r) => (m[1] === "neq") !== vals.includes(String(r[k])));
    }
    const one = (req.headers.accept || "").includes("vnd.pgrst.object");
    const answer = (l, code = 200) => (one ? (l.length === 1 ? send(code, l[0]) : send(406, { code: "PGRST116", details: `The result contains ${l.length} rows`, message: "no single row" })) : send(code, l, { "content-range": `0-${l.length}/${l.length}` }));
    if (req.method === "GET" || req.method === "HEAD") return answer(list);
    if (req.method === "DELETE") { state.db[table] = (state.db[table] ?? []).filter((r) => !list.includes(r)); return answer(list); }
    const data = JSON.parse(body || "{}");
    if (req.method === "PATCH") { for (const r of list) Object.assign(r, data); return answer(list); }
    const added = Array.isArray(data) ? data : [data];
    (state.db[table] ??= []).push(...added);
    return answer(added, 201);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { state, url: `http://127.0.0.1:${server.address().port}`, reset: () => { state.db = rows(); state.log.length = 0; state.files.length = 0; state.asleep = false; }, close: () => server.close() };
}
