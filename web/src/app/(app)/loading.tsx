import { SkyOrb } from "@/components/sky-orb";

/** Shown while a page's data loads. */
export default function Loading() {
  return (
    <div className="space-y-5" aria-busy="true" aria-live="polite">
      <div className="flex flex-col items-center gap-3 py-6">
        <SkyOrb size={72} busy />
        <p className="text-sm font-medium text-muted">Loading your radar…</p>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {[0, 1, 2].map((i) => <div key={i} className="skeleton h-40" />)}
      </div>
      <div className="skeleton h-64" />
    </div>
  );
}
