"use client";
import { useEffect, useState } from "react";
import { BellRing, LoaderCircle, Send } from "lucide-react";
import { Chip, btn } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/format";

function keyBytes(b64: string) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Settings → Notifications: push notifications on this phone/computer, even when the app is closed. */
export function PushToggle() {
  const [state, setState] = useState<"checking" | "unsupported" | "blocked" | "off" | "on">("checking");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return setState("unsupported");
      if (Notification.permission === "denied") return setState("blocked");
      const reg = await navigator.serviceWorker.register("/sw.js");
      const sub = await reg.pushManager.getSubscription();
      setState(sub ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, []);

  async function turnOn() {
    setBusy(true); setMsg("");
    try {
      if ((await Notification.requestPermission()) !== "granted") { setState("blocked"); return; }
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const res = await fetch("/api/push/key");
      const { key, error } = await res.json();
      if (!key) throw new Error(error || "no key");
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
      const j = sub.toJSON();
      const { error: e2 } = await createClient().from("push_subscriptions").upsert({
        endpoint: sub.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth, user_agent: navigator.userAgent.slice(0, 200),
      });
      if (e2) throw new Error(e2.message);
      setState("on"); setMsg("Turned on for this device.");
    } catch (e) {
      setMsg(`Couldn't turn on: ${(e as Error).message}`);
    } finally { setBusy(false); }
  }

  async function turnOff() {
    setBusy(true); setMsg("");
    try {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await createClient().from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
        await sub.unsubscribe();
      }
      setState("off");
    } finally { setBusy(false); }
  }

  async function test() {
    setBusy(true); setMsg("");
    try {
      const r = await (await fetch("/api/push/test", { method: "POST" })).json();
      setMsg(r.error ? `Test failed: ${r.error}` : r.sent ? `Sent to ${r.sent} device${r.sent === 1 ? "" : "s"}. It should pop up in a few seconds.` : "No devices yet: turn it on first.");
    } finally { setBusy(false); }
  }

  const chip = { checking: ["Checking…", undefined], unsupported: ["Not supported in this browser", "amber"], blocked: ["Blocked in browser settings", "rose"],
    off: ["Off on this device", undefined], on: ["On for this device", "good"] }[state] as [string, "good" | "amber" | "rose" | undefined];

  return (
    <div className="mt-5 rounded-2xl bg-[var(--glass)] p-4">
      <div className="flex flex-wrap items-center gap-2">
        <BellRing size={16} className="text-lagoon" />
        <span className="text-sm font-semibold">Phone notifications</span>
        <Chip tone={chip[1]}>{chip[0]}</Chip>
      </div>
      <p className="mt-1 text-xs text-faint">New jobs, recruiter replies, sent applications and walk-ins pop up on this phone even when the app is closed. Turn it on separately on each device. On iPhone, add the app to your Home Screen first.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {state === "on"
          ? <button onClick={turnOff} disabled={busy} className={cn(btn.base, btn.soft, "py-2")}>Turn off</button>
          : <button onClick={turnOn} disabled={busy || state === "unsupported" || state === "checking"} className={cn(btn.base, btn.primary, "py-2")}>
              {busy ? <LoaderCircle size={15} className="animate-spin" /> : <BellRing size={15} />} Turn on</button>}
        <button onClick={test} disabled={busy || state !== "on"} className={cn(btn.base, btn.soft, "py-2")}><Send size={14} /> Send a test</button>
        {state === "blocked" && <span className="text-xs text-muted">Allow notifications for this site in the browser settings, then reload.</span>}
        {msg && <span className="text-sm text-muted">{msg}</span>}
      </div>
    </div>
  );
}
