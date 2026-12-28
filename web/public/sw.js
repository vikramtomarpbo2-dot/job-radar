/* Seeker's Rest service worker: shows push notifications and handles their buttons (view, apply, open Gmail). */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

const ICON = "/icon-192.png?v=2";
const BADGE = "/badge-96.png?v=2"; // white silhouette: Android shows it in the status bar

self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { title: "Seeker’s Rest", body: event.data ? event.data.text() : "" }; }
  event.waitUntil(self.registration.showNotification(d.title || "Seeker’s Rest", {
    body: d.body || "",
    icon: ICON,
    badge: BADGE,
    tag: d.tag || undefined,
    renotify: Boolean(d.tag),
    silent: Boolean(d.silent),
    requireInteraction: Boolean(d.important),
    vibrate: d.silent ? undefined : [90, 50, 90],
    timestamp: Date.now(),
    actions: (d.actions || []).slice(0, 2),
    data: { url: d.url || "/", url2: d.url2 || "", job_id: d.job_id || "" },
  }));
});

async function openUrl(url) {
  const target = new URL(url || "/", self.location.origin).href;
  const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const w of wins) {
    if (w.url.startsWith(self.location.origin) && target.startsWith(self.location.origin)) { await w.focus(); return w.navigate(target); }
  }
  return self.clients.openWindow(target);
}

self.addEventListener("notificationclick", (event) => {
  const n = event.notification;
  const data = n.data || {};
  n.close();
  event.waitUntil((async () => {
    if (event.action === "gmail" && data.url2) return self.clients.openWindow(data.url2);
    if (event.action === "apply" && data.job_id) {
      try {
        const r = await fetch("/api/apply/request", { method: "POST", credentials: "include",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify({ job_id: data.job_id }) });
        const j = await r.json();
        return self.registration.showNotification(j.ok ? "📤 Applying for you" : "📭 Couldn’t apply automatically", {
          body: j.message || "", icon: ICON, badge: BADGE, tag: "apply-result", data: { url: j.url || `/jobs/${data.job_id}` },
        });
      } catch {
        return openUrl(`/jobs/${data.job_id}`);
      }
    }
    return openUrl(data.url);
  })());
});
