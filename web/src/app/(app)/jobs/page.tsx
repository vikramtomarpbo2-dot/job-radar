import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { LIST_COLUMNS, type JobListItem } from "@/lib/types";
import { Empty, btn } from "@/components/ui";
import { cn } from "@/lib/format";
import { FilterBar } from "./filter-bar";
import { JobRow } from "./job-row";

export const metadata = { title: "Jobs" };
const PAGE = 40;

type SP = { q?: string; country?: string; status?: string; min?: string; source?: string; sort?: string; page?: string };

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

  const pageHref = (p: number) => {
    const params = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]);
    params.set("page", String(p));
    return `/jobs?${params.toString()}`;
  };

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 px-1 pt-2">
        <div>
          <h1 className="reveal hero-text font-display text-[3.2rem] leading-none md:text-[4rem]">Jobs</h1>
          <p className="mt-1 text-muted">{total} {total === 1 ? "role" : "roles"} match these filters</p>
        </div>
      </header>

      <FilterBar countries={countries} sources={sources} />

      {error && <p className="text-rose">Couldn&apos;t load jobs: {error.message}</p>}
      {jobs.length === 0 ? (
        <Empty title="No roles match these filters">Clear a filter or lower the minimum match score.</Empty>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {jobs.map((j) => <JobRow key={j.id} job={j} />)}
        </ul>
      )}

      {pages > 1 && (
        <nav className="flex items-center justify-center gap-3 pt-2" aria-label="Pages">
          {page > 1 && <Link href={pageHref(page - 1)} className={cn(btn.base, btn.ghost)}>Previous</Link>}
          <span className="text-sm text-muted tabular">Page {page} of {pages}</span>
          {page < pages && <Link href={pageHref(page + 1)} className={cn(btn.base, btn.ghost)}>Next</Link>}
        </nav>
      )}
    </div>
  );
}
