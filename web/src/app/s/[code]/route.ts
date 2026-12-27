import { NextResponse, type NextRequest } from "next/server";
import { adminClient } from "@/lib/db/server";

// besides our own pages: a chat with a recruiter, a calendar invite, a Gmail search, and the job boards the scanner reads
const KNOWN = /^(?:wa\.me|calendar\.google\.com|mail\.google\.com|apna\.co|(?:[a-z0-9-]+\.)*(?:linkedin|indeed|naukri|naukrigulf|bayt|gulftalent|glassdoor|jobrapido|jobleads|bebee|talent|shine|timesjobs|internshala|iimjobs|instahyre)\.com|(?:www\.)?(?:adzuna|foundit|workindia|kitjob)\.in|(?:www\.)?(?:glassdoor|simplyhired)\.co\.in|in\.jooble\.org)$/;

/** Short links from WhatsApp messages: /s/aB3xY9 → the job page, the job on its site, a chat with the recruiter... */
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const home = new URL("/", req.url);
  if (!/^[A-Za-z0-9]{4,12}$/.test(code)) return NextResponse.redirect(home);
  const { data } = await adminClient().rpc("short_url", { p_code: code });
  const url = typeof data === "string" ? data : null;
  if (!url) return NextResponse.redirect(home);
  // only our own pages and sites we know
  let target = new URL(url, req.url);
  // links made before the move to AWS point at the old address: same page here
  if (target.hostname === "job-finder-phi-murex.vercel.app") target = new URL(target.pathname + target.search, home);
  const ok = target.origin === home.origin || (target.protocol === "https:" && KNOWN.test(target.hostname));
  return NextResponse.redirect(ok ? target : home, 302);
}
