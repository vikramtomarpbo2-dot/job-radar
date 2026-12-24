import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/db/server";

export const dynamic = "force-dynamic";
const TIERS = new Set(["full", "morning", "regular", "quick"]);

/** Status for Settings → Hourly scans: last start, last finished run. */
export async function GET() {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { supabase } = auth;
  const [{ data: trig }, { data: run }] = await Promise.all([
    supabase.from("scan_trigger").select("last_fired_at,last_scan,last_result").eq("id", 1).maybeSingle(),
    supabase.from("runs").select("started_at,fetched,new_jobs,errors").order("started_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  return NextResponse.json({ trigger: trig ?? null, lastRun: run ?? null, configured: Boolean(process.env.SCAN_URL && process.env.SCAN_KEY) });
}

/** "Scan now": asks the AWS scan trigger (Lambda) to start a scan on ECS Fargate. */
export async function POST(req: Request) {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { supabase } = auth;
  const url = process.env.SCAN_URL, key = process.env.SCAN_KEY;
  if (!url || !key) return NextResponse.json({ error: "The scan trigger isn't connected (SCAN_URL / SCAN_KEY)." }, { status: 500 });
  const body = await req.json().catch(() => ({}));
  const scan = TIERS.has(body?.scan) ? body.scan : "full";
  let result: Record<string, unknown>;
  try {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "x-scan-key": key },
      body: JSON.stringify({ scan }), cache: "no-store", signal: AbortSignal.timeout(15000) });
    result = { status: r.status, ...(await r.json().catch(() => ({}))) };
  } catch (e) {
    result = { status: 0, started: false, reason: e instanceof Error ? e.message : "couldn't reach the scan trigger" };
  }
  await supabase.from("scan_trigger").upsert({ id: 1, last_fired_at: new Date().toISOString(), last_scan: scan, last_result: result });
  return NextResponse.json(result, { status: result.started ? 200 : (result.status === 409 ? 409 : 502) });
}
