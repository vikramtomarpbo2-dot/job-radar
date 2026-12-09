import { Mascot } from "@/components/mascot";

/** Shown while a page's data loads. */
export default function Loading() {
  return (
    <div className="space-y-5" aria-busy="true" aria-live="polite">
      <div className="flex flex-col items-center gap-2 py-6">
        <Mascot size={96} mood="thinking" track={false} />
        <p className="text-sm font-semibold text-muted">Sky is fetching your jobs…</p>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {[0, 1, 2].map((i) => <div key={i} className="skeleton h-40" />)}
      </div>
      <div className="skeleton h-64" />
    </div>
  );
}
