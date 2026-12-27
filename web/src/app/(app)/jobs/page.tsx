import { BriefcaseBusiness, Rows3, Layers } from "lucide-react";
import Link from "next/link";
import { createClient } from "@/lib/db/server";
import { LIST_COLUMNS, type JobListItem } from "@/lib/types";
import { Empty, btn, PageHeader } from "@/components/ui";
import { cn, num } from "@/lib/format";
import { FilterBar } from "./filter-bar";
import { JobRow } from "./job-row";
import { Deck } from "./deck";

export const metadata = { title: "Jobs" };
const PAGE = 40;

type SP = { q?: string; country?: string; status?: string; min?: string; source?: string; sort?: string; page?: string; view?: string };

export default async function JobsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const page = Math.max(1, Number(sp.page) || 1);

  let query = supabase.from("jobs").select(LIST_COLUMNS, { count: "exact" });
  const status = sp.status || "open";
  if (status === "open") query = query.not("status", "in", "(hidden,rejected)");
  else query = query.eq("status", status);
  if (sp.q) {
    const q = sp.q.replace(/[%,()*]/g, " ").trim();
    if (q) query = query.or(`title.ilike.%${q}%,company.ilike.%${q}%,location.ilike.%${q}%`);
  }
  if (sp.country) query = query.eq("country", sp.country);
  if (sp.source) query = query.eq("source", sp.source);
  if (sp.min) query = query.gte("ai_score", Number(sp.min));
  query = sp.sort === "new"
    ? query.order("found_at", { ascending: false })
    : query.order("ai_score", { ascending: false, nullsFirst: false }).order("keyword_score", { ascending: false });
  query = query.range((page - 1) * PAGE, page * PAGE - 1);

  const [{ data, count, error }, { data: facets }] = await Promise.all([
    query,
    supabase.from("jobs").select("country,source").neq("status", "hidden").limit(3000),
  ]);
  const jobs = (data ?? []) as unknown as JobListItem[];
  const countries = [...new Set((facets ?? []).map((f) => f.country).filter(Boolean))].sort();
  const sources = [...new Set((facets ?? []).map((f) => f.source).filter(Boolean))].sort();
  const total = count ?? 0;
  const pages = Math.ceil(total / PAGE);

  const cards = sp.view === "cards";
  const viewHref = (v: "cards" | "list") => {
    const params = new URLSearchParams(Object.entries(sp).filter(([k, val]) => val && k !== "view" && k !== "page") as [string, string][]);
    if (v === "cards") params.set("view", "cards");
    const q = params.toString();
    return `/jobs${q ? `?${q}` : ""}`;
  };
  const pageHref = (p: number) => {
    const params = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]);
    params.set("page", String(p));
    return `/jobs?${params.toString()}`;
  };

  return (
    <div className="space-y-5">
      <PageHeader icon={<BriefcaseBusiness size={22} />} title="Jobs" sub={<><span className="font-bold text-ink">{num(total)}</span> {total === 1 ? "role matches" : "roles match"} these filters</>}
        aside={<div className="flex rounded-full border border-[var(--stroke)] bg-[var(--glass)] p-1" role="tablist" aria-label="View">
          <Link href={viewHref("list")} role="tab" aria-selected={!cards} className={cn("flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium", !cards ? "bg-[var(--c-yellow)] text-[var(--c-ink)]" : "text-muted hover:text-ink")}><Rows3 size={15} /> List</Link>
          <Link href={viewHref("cards")} role="tab" aria-selected={cards} className={cn("flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium", cards ? "bg-[var(--c-yellow)] text-[var(--c-ink)]" : "text-muted hover:text-ink")}><Layers size={15} /> Cards</Link>
        </div>} />

      <FilterBar countries={countries} sources={sources} />

      {error && <p className="text-rose">Couldn&apos;t load jobs: {error.message}</p>}
      {cards ? <Deck key={JSON.stringify(sp)} jobs={jobs} /> : jobs.length === 0 ? (
        <Empty title="No roles match these filters">Clear a filter or lower the minimum match score.</Empty>
      ) : (
        <ul className="flex flex-col gap-2">
          {jobs.map((j) => <JobRow key={j.id} job={j} />)}
        </ul>
      )}

      {!cards && pages > 1 && (
        <nav className="flex items-center justify-center gap-3 pt-2" aria-label="Pages">
          {page > 1 && <Link href={pageHref(page - 1)} className={cn(btn.base, btn.ghost)}>Previous</Link>}
          <span className="text-sm text-muted tabular">Page {num(page)} of {num(pages)}</span>
          {page < pages && <Link href={pageHref(page + 1)} className={cn(btn.base, btn.ghost)}>Next</Link>}
        </nav>
      )}
    </div>
  );
}
