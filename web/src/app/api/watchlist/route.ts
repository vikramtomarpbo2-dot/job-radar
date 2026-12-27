import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/db/server";
import { ATS_LABEL, atsApi, countJobs, detectAts, type Ats } from "@/lib/ats";

/** Adds a company careers page to the watchlist after checking it really returns jobs. */
export async function POST(req: Request) {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const { company, url, ats: givenAts, slug: givenSlug } = (await req.json().catch(() => null)) ?? {};
  const found = givenAts && givenSlug ? { ats: givenAts as Ats, slug: String(givenSlug).trim() } : detectAts(String(url ?? ""));
  if (!found || !Object.hasOwn(ATS_LABEL, found.ats) || !/^[\w.%-]{1,100}$/.test(found.slug) || /^\.+$/.test(found.slug)) {
    return NextResponse.json({ error: "Couldn't recognise that link. Paste the company's Greenhouse, Lever, Ashby, Workable or SmartRecruiters jobs page." }, { status: 400 });
  }
  let open = 0;
  try {
    const res = await fetch(atsApi(found.ats, found.slug), { headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!res.ok) {
      return NextResponse.json({ error: `${ATS_LABEL[found.ats]} has no job board called "${found.slug}" (HTTP ${res.status}). Check the link.` }, { status: 400 });
    }
    open = countJobs(found.ats, await res.json());
  } catch {
    return NextResponse.json({ error: `Couldn't reach ${ATS_LABEL[found.ats]} right now. Try again in a minute.` }, { status: 502 });
  }
  const name = String(company ?? "").trim() || found.slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const { data, error } = await auth.supabase.from("watchlist")
    .insert({ company: name.slice(0, 80), ats: found.ats, slug: found.slug, last_count: open, last_checked: new Date().toISOString() })
    .select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ entry: data, open });
}
