import { NextResponse, type NextRequest } from "next/server";
import { adminClient } from "@/lib/db/server";

// besides our own pages and the jobs we have saved: a chat with a recruiter, a calendar invite, a Gmail search, and the big job boards
const KNOWN = /^(?:wa\.me|calendar\.google\.com|mail\.google\.com|apna\.co|(?:[a-z0-9-]+\.)*(?:linkedin|indeed|naukri|naukrigulf|bayt|gulftalent|glassdoor|jobrapido|jobleads|bebee|talent|shine|timesjobs|internshala|iimjobs|hirist|instahyre|smartrecruiters)\.com|(?:www\.)?(?:adzuna|foundit|workindia|kitjob)\.in|(?:www\.)?(?:glassdoor|simplyhired)\.co\.in|in\.jooble\.org|himalayas\.app|www\.amazon\.jobs|(?:job-)?boards\.greenhouse\.io|jobs\.lever\.co|jobs\.ashbyhq\.com)$/;

/** Short links from WhatsApp messages: /s/aB3xY9 → the job page, the job on its site, a chat with the recruiter... */
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const home = new URL("/", req.url);
  if (!/^[A-Za-z0-9]{4,12}$/.test(code)) return NextResponse.redirect(home);
  const db = adminClient();
  const { data } = await db.rpc("short_url", { p_code: code });
  const url = typeof data === "string" ? data : null;
  if (!url) return NextResponse.redirect(home);
  // only our own pages, sites we know, and the address of a job we saved (an employer's own career site)
  let target: URL;
  try { target = new URL(url, req.url); } catch { return NextResponse.redirect(home); }
  // links made before the move to AWS point at the old address: same page here
  if (target.hostname === "job-finder-phi-murex.vercel.app") target = new URL(target.pathname + target.search, home);
  let ok = target.origin === home.origin || (target.protocol === "https:" && KNOWN.test(target.hostname));
  if (!ok && target.protocol === "https:") {
    const { data: job } = await db.from("jobs").select("id").eq("url", url).limit(1);
    ok = Boolean(job?.length);
  }
  return NextResponse.redirect(ok ? target : home, 302);
}
