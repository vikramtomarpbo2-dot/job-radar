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
    <div className="glass-strong z-20 rounded-[18px] p-2.5 lg:sticky lg:top-3">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} className="field pl-10 pr-10"
            placeholder="Search title, company or city" aria-label="Search jobs" />
          {pending && <LoaderCircle size={16} className="absolute right-3.5 top-1/2 -translate-y-1/2 animate-spin text-faint" />}
        </div>
        <div className="no-scrollbar -mx-2.5 flex gap-2 overflow-x-auto px-2.5 sm:mx-0 sm:grid sm:grid-cols-4 sm:overflow-visible sm:px-0 lg:flex">
          <select className="field w-auto shrink-0 py-2 sm:w-full sm:py-[0.72rem] lg:w-36" value={sp.get("status") ?? "open"} onChange={(e) => set("status", e.target.value === "open" ? null : e.target.value)} aria-label="Status">
            {STATUSES.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
          </select>
          <select className="field w-auto shrink-0 py-2 sm:w-full sm:py-[0.72rem] lg:w-36" value={sp.get("source") ?? ""} onChange={(e) => set("source", e.target.value || null)} aria-label="Source">
            <option value="">All sources</option>
            {sources.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select className="field w-auto shrink-0 py-2 sm:w-full sm:py-[0.72rem] lg:w-36" value={sp.get("sort") ?? "score"} onChange={(e) => set("sort", e.target.value === "score" ? null : e.target.value)} aria-label="Sort">
            <option value="score">Best match</option>
            <option value="new">Newest</option>
          </select>
          <select className="field w-auto shrink-0 py-2 sm:hidden" value={String(min)} onChange={(e) => set("min", e.target.value === "0" ? null : e.target.value)} aria-label="Minimum match score">
            {[0, 50, 60, 70, 75, 80, 90].map((v) => <option key={v} value={v}>{v ? `Match ${v}%+` : "Any match"}</option>)}
          </select>
          <label className="hidden items-center gap-3 rounded-[14px] border border-[var(--stroke)] bg-[rgba(255,255,255,0.04)] px-3.5 py-2.5 text-sm text-muted sm:flex lg:w-60">
            <span className="w-20 shrink-0 whitespace-nowrap font-semibold">Match {min}%+</span>
            <input type="range" min={0} max={90} step={5} defaultValue={min} className="min-w-0 flex-1"
              onMouseUp={(e) => set("min", (e.target as HTMLInputElement).value === "0" ? null : (e.target as HTMLInputElement).value)}
              onTouchEnd={(e) => set("min", (e.target as HTMLInputElement).value === "0" ? null : (e.target as HTMLInputElement).value)}
              onKeyUp={(e) => set("min", (e.target as HTMLInputElement).value === "0" ? null : (e.target as HTMLInputElement).value)}
              aria-label="Minimum match score" />
          </label>
        </div>
      </div>
      <div className="mt-2.5 flex gap-1.5 overflow-x-auto no-scrollbar">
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
      className={cn("shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors duration-150",
        active ? "bg-[var(--c-yellow)] text-[var(--c-ink)]" : "border border-[var(--stroke)] bg-[var(--glass)] text-muted hover:text-ink")}>
      {label}
    </button>
  );
}
