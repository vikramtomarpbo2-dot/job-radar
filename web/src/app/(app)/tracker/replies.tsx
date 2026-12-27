"use client";
import Link from "next/link";
import { useState } from "react";
import { Check, ChevronDown, Mail } from "lucide-react";
import { createClient } from "@/lib/db/client";
import type { Reply } from "@/lib/types";
import { Chip, Panel, PanelTitle, btn } from "@/components/ui";
import { cn, timeAgo } from "@/lib/format";

export type ReplyRow = Reply & { title: string; company: string };

const FIRST = 4; // those that wait for you always show; the others open with "Show all"
const KIND: Record<string, string> = {
  in_person: "Interview", online: "Online interview", details: "Asks for details", offer: "Offer", documents: "Asks for documents",
  money: "Asks for money", rejected: "Not moving forward", portal: "Apply on their website", received: "Received", auto: "Automatic reply", other: "Reply",
};

/** What recruiters wrote back, and the exact answer that went out. */
export function Replies({ initial }: { initial: ReplyRow[] }) {
  const [rows, setRows] = useState(initial);
  const [error, setError] = useState("");
  const [all, setAll] = useState(false);
  const waiting = rows.filter((r) => r.state === "needs_you").length;

  async function done(id: string) {
    const { error } = await createClient().from("replies").update({ state: "done" }).eq("id", id);
    if (error) return setError("Couldn't save that. Try again.");
    setError("");
    setRows((all) => all.map((r) => (r.id === id ? { ...r, state: "done" } : r)));
  }

  return (
    <Panel className="p-5 md:p-6">
      <PanelTitle aside={waiting > 0 && <Chip tone="amber">{waiting} need{waiting === 1 ? "s" : ""} your answer</Chip>}>Recruiter replies</PanelTitle>
      <ul className="space-y-2">
        {rows.slice(0, all ? rows.length : Math.max(FIRST, waiting)).map((r) => (
          <li key={r.id} className="glass-flat rounded-2xl px-4 py-3">
            <details className="group">
              <summary className="flex cursor-pointer list-none items-start gap-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{r.company || r.from_email} <span className="font-normal text-muted">· {r.title}</span></span>
                  {r.summary && <span className="mt-0.5 block text-sm text-muted">{r.summary}</span>}
                  <span className="mt-2 flex flex-wrap items-center gap-1.5">
                    <Chip tone={r.kind === "in_person" || r.kind === "online" ? "good" : r.kind === "money" || r.kind === "rejected" ? "rose" : undefined}>{KIND[r.kind] ?? "Reply"}</Chip>
                    {r.state === "answered" && <Chip tone="lagoon"><Check size={13} />Answered for you</Chip>}
                    {(r.state === "needs_you" || r.state === "answering") && <Chip tone="amber">Needs your answer</Chip>}
                    {r.open_questions.length > 0 && r.state === "answered" && <Chip tone="amber">Also asked: {r.open_questions.join("; ")}</Chip>}
                    <span className="text-xs text-faint">{timeAgo(r.received_at)}</span>
                  </span>
                </span>
                <ChevronDown size={18} className="mt-1 shrink-0 text-muted transition-transform group-open:rotate-180" />
              </summary>
              <div className="mt-3 grid gap-3 text-sm md:grid-cols-2">
                <div>
                  <p className="mb-1 font-semibold">They wrote</p>
                  <p className="whitespace-pre-line break-words text-muted">{r.body || r.subject}</p>
                </div>
                {r.answer && (
                  <div>
                    <p className="mb-1 font-semibold">{r.state === "answered" ? "Sent for you" : "Draft, not sent"}</p>
                    <p className="whitespace-pre-line break-words text-muted">{r.answer}</p>
                  </div>
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <a href={`https://mail.google.com/mail/u/0/#search/${encodeURIComponent(`from:${r.from_email}`)}`} target="_blank" rel="noreferrer"
                  className={cn(btn.base, btn.soft, "py-2 text-sm")}><Mail size={15} /> Open in Gmail</a>
                <Link href={`/jobs/${r.job_id}`} className={cn(btn.base, btn.soft, "py-2 text-sm")}>View job</Link>
                {r.state === "needs_you" && <button onClick={() => done(r.id)} className={cn(btn.base, btn.soft, "py-2 text-sm")}><Check size={15} /> I&apos;ve answered</button>}
              </div>
            </details>
          </li>
        ))}
      </ul>
      {!all && rows.length > Math.max(FIRST, waiting) && (
        <button onClick={() => setAll(true)} className={cn(btn.base, btn.soft, "mt-3 w-full py-2 text-sm")}>Show all {rows.length} replies</button>
      )}
      {error && <p className="mt-3 text-sm text-rose">{error}</p>}
    </Panel>
  );
}
