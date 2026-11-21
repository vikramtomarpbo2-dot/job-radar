"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Search, LoaderCircle, X } from "lucide-react";
import { cn, flagOf } from "@/lib/format";

const STATUSES = [
  { v: "open", l: "All open" }, { v: "new", l: "To review" }, { v: "saved", l: "Saved" },
  { v: "applied", l: "Applied" }, { v: "interview", l: "Interviewing" }, { v: "rejected", l: "Closed" }, { v: "hidden", l: "Hidden" },
];

export function FilterBar({ countries, sources }: { countries: string[]; sources: string[] }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [pending, start] = useTransition();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const inputRef = useRef<HTMLInputElement>(null);

  function set(key: string, value: string | null) {
    const params = new URLSearchParams(sp.toString());
    if (value) params.set(key, value); else params.delete(key);
    params.delete("page");
    start(() => router.replace(`/jobs?${params.toString()}`, { scroll: false }));
  }

  useEffect(() => {
    const t = setTimeout(() => { if ((sp.get("q") ?? "") !== q) set("q", q.trim() || null); }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const country = sp.get("country") ?? "";
  const min = Number(sp.get("min") ?? 0);
  const active = ["country", "source", "min", "status", "q"].some((k) => sp.get(k));

  return (
    <div className="glass sticky top-3 z-30 rounded-[24px] p-3 md:top-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} className="field pl-10 pr-10"
            placeholder="Search title, company or city" aria-label="Search jobs" />
          {pending && <LoaderCircle size={16} className="absolute right-3.5 top-1/2 -translate-y-1/2 animate-spin text-faint" />}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:flex">
          <select className="field lg:w-36" value={sp.get("status") ?? "open"} onChange={(e) => set("status", e.target.value === "open" ? null : e.target.value)} aria-label="Status">
            {STATUSES.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
          </select>
          <select className="field lg:w-36" value={sp.get("source") ?? ""} onChange={(e) => set("source", e.target.value || null)} aria-label="Source">
            <option value="">All sources</option>
            {sources.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select className="field lg:w-36" value={sp.get("sort") ?? "score"} onChange={(e) => set("sort", e.target.value === "score" ? null : e.target.value)} aria-label="Sort">
            <option value="score">Best match</option>
            <option value="new">Newest</option>
          </select>
          <label className="col-span-2 flex items-center gap-3 rounded-[14px] border-2 border-[var(--stroke-strong)] bg-surface px-3 py-2 text-sm text-muted sm:col-span-1 lg:w-56">
            <span className="w-20 shrink-0 whitespace-nowrap font-semibold">🎯 {min}%+</span>
            <input type="range" min={0} max={90} step={5} defaultValue={min} className="min-w-0 flex-1"
              onMouseUp={(e) => set("min", (e.target as HTMLInputElement).value === "0" ? null : (e.target as HTMLInputElement).value)}
              onTouchEnd={(e) => set("min", (e.target as HTMLInputElement).value === "0" ? null : (e.target as HTMLInputElement).value)}
              onKeyUp={(e) => set("min", (e.target as HTMLInputElement).value === "0" ? null : (e.target as HTMLInputElement).value)}
              aria-label="Minimum match score" />
          </label>
        </div>
      </div>
      <div className="mt-3 flex gap-2 overflow-x-auto scroll-thin pb-1">
        <CountryChip label="All countries" active={!country} onClick={() => set("country", null)} />
        {countries.map((c) => (
          <CountryChip key={c} label={`${flagOf(c)} ${c}`} active={country === c} onClick={() => set("country", country === c ? null : c)} />
        ))}
        {active && (
          <button onClick={() => { setQ(""); start(() => router.replace("/jobs")); }}
            className="ml-auto flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-sm font-semibold text-rose hover:underline">
            <X size={14} /> Clear filters
          </button>
        )}
      </div>
    </div>
  );
}

function CountryChip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-pressed={active}
      className={cn("shrink-0 rounded-full border-2 px-3.5 py-1.5 text-sm font-semibold transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(.34,1.56,.64,1)]",
        active ? "-rotate-2 border-[var(--c-ink)] bg-[var(--c-pink)] text-[var(--c-ink)]" : "border-[var(--stroke-strong)] text-muted hover:-translate-y-0.5 hover:border-[var(--edge)] hover:text-ink")}>
      {label}
    </button>
  );
}
