// Seeker's Rest Autofill: a ⚡ button on application forms; fills this frame when you ask for it.
// Your details go into a page only after a real press by you: a page's own scripts can click buttons too, so clicks that
// the browser didn't mark as yours (event.isTrusted) are ignored, and background.js hands nothing to a tab you didn't ask for.
(() => {
  if (window.__seekersAutofill) return;
  window.__seekersAutofill = true;
  const TOP = window === window.top;

  // Application forms often sit in a frame from the company's hiring system. Those are filled together with the page;
  // a frame from anyone else (an ad, a widget) gets its own button first.
  const HIRING = /(?:^|\.)(?:greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|myworkday(?:jobs|site)?\.com|icims\.com|bamboohr\.com|teamtailor\.com|recruitee\.com|jobvite\.com|taleo\.net|successfactors\.(?:com|eu)|sapsf\.(?:com|eu)|oraclecloud\.com|breezy\.hr|personio\.(?:com|de)|pinpointhq\.com|freshteam\.com|zohorecruit\.(?:com|in)|zohopublic\.(?:com|in)|keka\.com|darwinbox\.(?:in|com)|naukri\.com|indeed\.com|linkedin\.com)$/i;

  const site = (host) => {
    const p = host.toLowerCase().split(".");
    return p.slice(p.length > 2 && p[p.length - 1].length === 2 && p[p.length - 2].length <= 3 ? -3 : -2).join("."); // acme.co.in, acme.com
  };
  function topHost() {
    try { return new URL(location.ancestorOrigins[location.ancestorOrigins.length - 1]).hostname; } catch { return ""; }
  }
  const knownFrame = () => TOP || site(topHost()) === site(location.hostname) || HIRING.test(location.hostname);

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
    if (TOP && location.protocol === "http:" && !window.confirm("This page isn’t encrypted: what you fill in can be read on the way. Fill it anyway?")) return;
    const res = await chrome.runtime.sendMessage({ type: "data" });
    if (!res || res.error) {
      if (TOP) SeekersAutofill.toast(document, res?.error === "not_connected"
        ? "⚡ <b>Connect Seeker’s Rest first</b><br>Click the extension icon and paste your connection code (Seeker’s Rest → Profile → Autofill)."
        : "⚡ <b>Autofill couldn’t start</b><br>" + SeekersAutofill.esc(res?.error || ""), 9000);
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
    if (msg.type === "fill") {
      if (msg.frame || TOP || (knownFrame() && fieldCount() > 0)) run().finally(() => reply({ ok: true }));
      else { if (window.innerWidth >= 200 && window.innerHeight >= 150) addButton(); reply({ ok: true }); }
      return true;
    }
  });

  // The button sits in a closed box (shadow root) the page can't restyle or press, and Chrome itself says whether you can really
  // see it: a page could otherwise make it see-through and stretch it under your next click.
  const BOX = ":host{all:initial!important;position:fixed!important;z-index:2147483646!important;right:18px!important;bottom:18px!important;" +
    "display:block!important;width:auto!important;height:auto!important;opacity:1!important;transform:none!important;filter:none!important}";
  function addButton() {
    if (document.getElementById("sr-fab") || fieldCount() < 3) return;
    const host = document.createElement("div");
    host.id = "sr-fab";
    const box = host.attachShadow({ mode: "closed" });
    const css = new CSSStyleSheet();
    css.replaceSync(BOX);
    box.adoptedStyleSheets = [css];
    const b = document.createElement("button");
    b.type = "button";
    b.innerHTML = "⚡ <span>Autofill</span>";
    b.title = TOP ? "Fill this form from Seeker’s Rest" : `Fill this part (${location.hostname}) from Seeker’s Rest`;
    b.style.cssText = "display:flex;align-items:center;gap:6px;border:0;" +
      "border-radius:999px;padding:12px 18px;background:linear-gradient(135deg,#38bdf8,#6366f1);color:#fff;" +
      "font:700 14px system-ui,-apple-system,Segoe UI,sans-serif;box-shadow:0 10px 30px rgba(56,189,248,.45);cursor:pointer";
    let inView = false;
    const watch = new IntersectionObserver((list) => { inView = list[list.length - 1].isVisible === true; }, { threshold: [1], trackVisibility: true, delay: 100 });
    watch.observe(b);
    b.addEventListener("click", (e) => {
      if (!e.isTrusted) return; // the page's own script pressed it, not you
      const last = watch.takeRecords().pop();
      if (last) inView = last.isVisible === true;
      if (!inView) {
        SeekersAutofill.toast(document, "⚡ <b>Something on this page covers the Autofill button</b><br>Click the Seeker’s Rest icon next to the address bar and press Fill there.", 9000);
        return;
      }
      b.style.opacity = ".6";
      chrome.runtime.sendMessage({ type: "fillTab" }).finally(() => setTimeout(() => (b.style.opacity = "1"), 1500));
    });
    box.appendChild(b);
    document.body.appendChild(host);
  }

  if (!TOP) return;
  let timer = null;
  const schedule = () => { clearTimeout(timer); timer = setTimeout(addButton, 1200); };
  schedule();
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
})();
