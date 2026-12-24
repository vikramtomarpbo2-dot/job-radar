import { NextResponse, type NextRequest } from "next/server";
import { adminClient } from "@/lib/db/server";

/** Short links from WhatsApp messages: /s/aB3xY9 → the job page, a calendar invite, a LinkedIn or Gmail search. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const home = new URL("/", req.url);
  if (!/^[A-Za-z0-9]{4,12}$/.test(code)) return NextResponse.redirect(home);
  const { data } = await adminClient().rpc("short_url", { p_code: code });
  const url = typeof data === "string" ? data : null;
  if (!url) return NextResponse.redirect(home);
  // only our own pages and a few well-known sites
  let target = new URL(url, req.url);
  // links made before the move to AWS point at the old address: same page here
  if (target.hostname === "job-finder-phi-murex.vercel.app") target = new URL(target.pathname + target.search, home);
  const ok = target.origin === home.origin || /^(calendar\.google\.com|www\.linkedin\.com|mail\.google\.com|www\.naukri\.com)$/.test(target.hostname);
  return NextResponse.redirect(ok ? target : home, 302);
}
