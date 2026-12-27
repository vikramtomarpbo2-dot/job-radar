const $ = (id) => document.getElementById(id);
const say = (t) => ($("msg").textContent = t);
const tab = async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0];

async function show() {
  const s = await chrome.runtime.sendMessage({ type: "status" });
  $("connect").classList.toggle("hidden", s.connected);
  $("main").classList.toggle("hidden", !s.connected);
  if (s.connected) $("who").textContent = s.name ? `Connected as ${s.name}` : "Connected";
}

$("go").onclick = async () => {
  say("Checking…");
  const r = await chrome.runtime.sendMessage({ type: "connect", token: $("code").value });
  say(r.error ? r.error : `Connected${r.cv ? " · CV ready to upload" : " · no CV on your profile yet"}`);
  show();
};
$("fill").onclick = async () => {
  const t = await tab();
  await chrome.runtime.sendMessage({ type: "ask", tabId: t.id });
  chrome.tabs.sendMessage(t.id, { type: "fill" }).then(() => window.close()).catch(() => say("This page can’t be filled (open the job’s application form)."));
};
$("applied").onclick = async () => {
  const t = await tab();
  say("Saving…");
  const r = await chrome.runtime.sendMessage({ type: "applied", page: { url: t.url, title: t.title, company: "" } });
  say(r.ok ? (r.result === "added" ? "✅ Added to your tracker as Applied" : "✅ Marked as applied") : r.error || "Couldn’t save");
};
$("refresh").onclick = async () => { say("Reloading…"); const r = await chrome.runtime.sendMessage({ type: "refresh" }); say(r.error || "✅ Details and CV reloaded"); };
$("out").onclick = async () => { await chrome.runtime.sendMessage({ type: "disconnect" }); say(""); show(); };
show();
