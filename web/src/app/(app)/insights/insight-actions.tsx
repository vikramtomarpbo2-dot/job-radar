"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { LoaderCircle, Sparkles, RefreshCw } from "lucide-react";
import { btn } from "@/components/ui";
import { cn } from "@/lib/format";

export function SalaryButton({ missing, aiReady }: { missing: number; aiReady: boolean }) {
  const router = useRouter();
  const [left, setLeft] = useState(missing);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!aiReady) return null;
  async function run() {
    setBusy(true); setErr("");
    let remaining = left, rounds = 0;
    while (remaining > 0 && rounds < 30) {
      const res = await fetch("/api/ai/salary", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErr(data.error ?? "Estimate failed."); break; }
      remaining = data.remaining; setLeft(remaining); rounds++;
      if (!data.done) break;
    }
    setBusy(false);
    router.refresh();
  }
  return (
    <div className="text-right">
      <button onClick={run} disabled={busy} className={cn(btn.base, btn.ghost, "py-2 text-sm")}>
        {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Sparkles size={15} />}
        {busy ? `Estimating… ${left} left` : `Estimate pay for ${left} role${left === 1 ? "" : "s"}`}
      </button>
      {err && <p className="mt-1 text-xs text-rose">{err}</p>}
    </div>
  );
}

export function PlanButton({ has, aiReady }: { has: boolean; aiReady: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!aiReady) return null;
  async function run() {
    setBusy(true); setErr("");
    const res = await fetch("/api/ai/skills", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(data.error ?? "Couldn't build the plan."); return; }
    router.refresh();
  }
  return (
    <div className="text-right">
      <button onClick={run} disabled={busy} className={cn(btn.base, has ? btn.quiet : btn.primary, has ? "px-0 py-0 text-sm" : "py-2 text-sm")}>
        {busy ? <LoaderCircle size={15} className="animate-spin" /> : has ? <RefreshCw size={15} /> : <Sparkles size={15} />}
        {busy ? "Building…" : has ? "Rebuild" : "Build my plan"}
      </button>
      {err && <p className="mt-1 max-w-56 text-xs text-rose">{err}</p>}
    </div>
  );
}
