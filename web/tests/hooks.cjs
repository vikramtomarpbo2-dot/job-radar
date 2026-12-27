// Loaded into the test server only (NODE_OPTIONS=--require): everything the app would send to the outside world lands here
// instead. Mail to Gmail goes to a small mail server in this process, AI and Telegram calls get a canned answer, and any other
// outside address is refused, so a test can never reach a real recruiter, inbox or service.
const net = require("node:net");
const tls = require("node:tls");
const http = require("node:http");

const LOG = process.env.TEST_LOG_URL;
const note = (kind, data) => new Promise((done) => {
  const r = http.request(LOG, { method: "POST", headers: { "content-type": "application/json" } }, (res) => { res.resume(); res.on("end", done); });
  r.on("error", done);
  r.end(JSON.stringify({ kind, ...data }));
});

const smtp = net.createServer((s) => {
  let data = null, mail = { from: "", to: [] };
  s.write("220 test\r\n");
  let buf = "";
  s.on("data", async (chunk) => {
    buf += chunk.toString("utf8");
    for (let i; (i = buf.indexOf("\r\n")) >= 0;) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (data !== null) {
        if (line === ".") { await note("mail", { ...mail, text: data }); data = null; mail = { from: "", to: [] }; s.write("250 ok\r\n"); } else data += line + "\n";
      } else if (/^EHLO/i.test(line)) s.write("250-test\r\n250 AUTH PLAIN LOGIN\r\n");
      else if (/^AUTH/i.test(line)) s.write("235 ok\r\n");
      else if (/^MAIL FROM/i.test(line)) { mail.from = line; s.write("250 ok\r\n"); }
      else if (/^RCPT TO/i.test(line)) { mail.to.push(line.replace(/^RCPT TO:/i, "").trim()); s.write("250 ok\r\n"); }
      else if (/^DATA/i.test(line)) { data = ""; s.write("354 go\r\n"); }
      else if (/^QUIT/i.test(line)) { s.write("221 bye\r\n"); s.end(); }
      else s.write("250 ok\r\n");
    }
  });
  s.on("error", () => null);
});
const ready = new Promise((r) => smtp.listen(0, "127.0.0.1", () => r(smtp.address().port)));
smtp.unref();

const dns = require("node:dns");
for (const f of ["resolve4", "resolve6", "lookup"]) {
  const real = dns[f];
  dns[f] = function (host, ...rest) {
    if (host !== "smtp.gmail.com") return real.call(this, host, ...rest);
    const cb = rest.pop();
    if (f === "lookup") return rest[0]?.all ? cb(null, [{ address: "127.0.0.1", family: 4 }]) : cb(null, "127.0.0.1", 4);
    return cb(null, f === "resolve4" ? ["127.0.0.1"] : []);
  };
}

const LOCAL = /^(?:127\.0\.0\.1|localhost|::1)$/;
const tlsConnect = tls.connect;
tls.connect = function (...args) {
  const o = typeof args[0] === "object" ? args[0] : { port: args[0], host: args[1] };
  const cb = args.find((a) => typeof a === "function");
  if (o.host === "smtp.gmail.com" || o.servername === "smtp.gmail.com") {
    const sock = new net.Socket();
    sock.authorized = true;
    ready.then((port) => sock.connect(port, "127.0.0.1", cb));
    return sock;
  }
  if (!LOCAL.test(o.host || o.servername || "")) throw new Error(`test: no outside connection to ${o.host || o.servername}`);
  return tlsConnect.apply(this, args);
};

const realFetch = globalThis.fetch;
globalThis.fetch = async function (input, init) {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (LOCAL.test(url.hostname)) return realFetch(input, init);
  await note("fetch", { url: url.href, body: typeof init?.body === "string" ? init.body.slice(0, 20000) : "" });
  if (url.hostname === "api.groq.com" && url.pathname.endsWith("/models")) return Response.json({ data: [{ id: "openai/gpt-oss-20b", active: true }] });
  if (url.hostname === "api.groq.com") return Response.json({ choices: [{ message: { content: JSON.stringify({ answer: "I built Excel reports.", reply: "Hi", links: [] }) } }] });
  if (url.hostname === "api.telegram.org") return Response.json({ ok: true });
  throw new Error(`test: no outside call to ${url.hostname}`);
};
