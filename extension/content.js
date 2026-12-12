// Seeker's Rest Autofill: a ⚡ button on application forms; fills this frame when asked.
(() => {
  if (window.__seekersAutofill) return;
  window.__seekersAutofill = true;
  const TOP = window === window.top;

  function fieldCount() {
    return [...document.querySelectorAll("input,select,textarea")].filter((el) => {
      const t = (el.type || "").toLowerCase();
      if (/^(hidden|search|submit|button|reset|image|checkbox|radio)$/.test(t) || el.disabled) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }).length;
  }

  function companyGuess() {
    const og = document.querySelector('meta[property="og:site_name"]')?.content;
    return og || document.title.split(/[|\-–—·]/).pop().trim().slice(0, 80);
  }

  async function run() {
    const res = await chrome.runtime.sendMessage({ type: "data" });
    if (!res || res.error) {
      if (TOP) SeekersAutofill.toast(document, res?.error === "not_connected"
        ? "⚡ <b>Connect Seeker’s Rest first</b><br>Click the extension icon and paste your connection code (Seeker’s Rest → Profile → Autofill)."
        : "⚡ <b>Autofill couldn’t start</b><br>" + (res?.error || ""), 9000);
      return;
    }
    let cvFile = null;
    if (res.cv) {
      const bytes = Uint8Array.from(atob(res.cv.b64), (c) => c.charCodeAt(0));
      cvFile = new File([bytes], res.cv.name, { type: "application/pdf" });
    }
    const page = { title: document.title, url: location.href, company: companyGuess(), text: (document.body?.innerText || "").slice(0, 3000) };
    await SeekersAutofill.fill(res.data, {
      cvFile,
      answer: async (question, max) => (await chrome.runtime.sendMessage({ type: "answer", question, max, page }))?.answer || "",
      markApplied: TOP ? () => chrome.runtime.sendMessage({ type: "applied", page: { url: location.href, title: document.title, company: page.company } }) : null,
    });
  }

  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (msg.type === "fill") { if (fieldCount() > 0 || TOP) run().finally(() => reply({ ok: true })); else reply({ ok: true }); return true; }
  });

  if (!TOP) return;
  function addButton() {
    if (document.getElementById("sr-fab") || fieldCount() < 3) return;
    const b = document.createElement("button");
    b.id = "sr-fab";
    b.type = "button";
    b.innerHTML = "⚡ <span>Autofill</span>";
    b.title = "Fill this form from Seeker’s Rest";
    b.style.cssText = "position:fixed;z-index:2147483646;right:18px;bottom:18px;display:flex;align-items:center;gap:6px;border:0;" +
      "border-radius:999px;padding:12px 18px;background:linear-gradient(135deg,#38bdf8,#6366f1);color:#fff;" +
      "font:700 14px system-ui,-apple-system,Segoe UI,sans-serif;box-shadow:0 10px 30px rgba(56,189,248,.45);cursor:pointer";
    b.onclick = () => { b.style.opacity = ".6"; chrome.runtime.sendMessage({ type: "fillTab" }).finally(() => setTimeout(() => (b.style.opacity = "1"), 1500)); };
    document.body.appendChild(b);
  }
  let timer = null;
  const schedule = () => { clearTimeout(timer); timer = setTimeout(addButton, 1200); };
  schedule();
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
})();
