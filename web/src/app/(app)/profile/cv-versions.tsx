import Link from "next/link";
import { FileText } from "lucide-react";
import { Chip, Panel, PanelTitle, btn } from "@/components/ui";
import { cn, timeAgo } from "@/lib/format";
import type { CvVersion } from "@/lib/types";

/** One CV per kind of role, written by the scanner from your own CV for what the postings of that role ask for. */
export function CvVersions({ versions, hasCv }: { versions: CvVersion[]; hasCv: boolean }) {
  return (
    <Panel className="p-5 md:p-6">
      <div id="cv-versions" className="scroll-mt-24" />
      <PanelTitle>Your CV by role</PanelTitle>
      <p className="-mt-2 mb-4 max-w-2xl text-sm text-muted">
        {versions.length ? "Use these on job sites that ask you to upload a CV. Applications by email get a CV of their own for each job."
          : hasCv ? "The next scans write a version for each kind of role you look for, two per hour." : "Upload your CV first. Then a version for each kind of role appears here."}
      </p>
      <ul className="grid gap-3 md:grid-cols-2">
        {versions.map((v) => (
          <li key={v.role} className="glass-flat flex flex-col rounded-2xl p-4">
            <div className="flex items-start justify-between gap-3">
              <p className="font-semibold leading-snug">{v.name}</p>
              {v.cv.ats && <Chip tone={v.cv.ats.score >= 70 ? "good" : "amber"}>{v.cv.ats.score}% of keywords</Chip>}
            </div>
            {!!v.cv.ats?.missing.length && (
              <p className="mt-2 text-sm text-muted">Often asked, not in your CV: <span className="text-ink">{v.cv.ats.missing.slice(0, 5).map((m) => {
                const share = v.asked.find((a) => a.term === m)?.percent;
                return share ? `${m} (${share}%)` : m;
              }).join(", ")}</span></p>
            )}
            <div className="mt-auto flex items-center justify-between gap-3 pt-3">
              <Link href={`/cv/role/${v.role}`} className={cn(btn.base, btn.soft, "py-2 text-sm")}><FileText size={15} /> Open and save as PDF</Link>
              <span className="text-xs text-faint" suppressHydrationWarning>{timeAgo(v.updated_at)}</span>
            </div>
          </li>
        ))}
      </ul>
      {versions.some((v) => v.cv.ats?.missing.length) && (
        <p className="mt-4 text-sm text-muted">Do you know one of the missing skills? Add it to your CV and upload it again: every version and every application then shows it.</p>
      )}
    </Panel>
  );
}
