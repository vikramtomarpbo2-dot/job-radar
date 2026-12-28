"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Check, ChevronDown, Copy, Mail, MessageCircle, Phone, RotateCcw } from "lucide-react";
import { createClient } from "@/lib/db/client";
import { Chip, Empty, Panel, btn } from "@/components/ui";
import { cn, gmailComposeUrl, prettyPhone, timeAgo, whatsappUrl } from "@/lib/format";
import type { HrContact } from "@/lib/types";

export type ContactRow = HrContact & { mailed_at: string | null; answered_at: string | null };
const DAY = 86400e3;
const PAGE = 20;

const TABS = [
  { k: "write", l: "To message" },
  { k: "again", l: "Follow up" },
  { k: "mail", l: "Email only" },
  { k: "sent", l: "Messaged" },
  { k: "all", l: "All" },
] as const;
type Tab = (typeof TABS)[number]["k"];

const initials = (r: ContactRow) => (r.name || r.company || "HR").split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");

/** Who to write to, with the message ready. Opening the chat marks the contact as messaged. */
export function Book({ initial, now }: { initial: ContactRow[]; now: number }) {
  const [rows, setRows] = useState(initial);
  const [tab, setTab] = useState<Tab>(initial.some((r) => r.phone && r.state === "new") ? "write" : "all");
  const [shown, setShown] = useState(PAGE);
  const [error, setError] = useState("");

  const groups = useMemo(() => ({
    write: rows.filter((r) => r.phone && r.state === "new"),
    again: rows.filter((r) => r.phone && r.state === "messaged" && r.messaged_at && now - Date.parse(r.messaged_at) >= 2.5 * DAY && !r.answered_at),
    mail: rows.filter((r) => !r.phone && r.state !== "done"),
    sent: rows.filter((r) => r.state === "messaged" || r.state === "answered"),
    all: rows,
  }), [rows, now]);
  const list = groups[tab];

  async function mark(r: ContactRow, state: HrContact["state"]) {
    const messaged_at = state === "messaged" ? new Date().toISOString() : r.messaged_at;
    setRows((all) => all.map((x) => (x.contact_key === r.contact_key ? { ...x, state, messaged_at } : x)));
    const { error } = await createClient().from("hr_contacts").update({ state, messaged_at }).eq("contact_key", r.contact_key);
    if (error) {
      setRows((all) => all.map((x) => (x.contact_key === r.contact_key ? r : x)));
      setError("Couldn't save that. Try again.");
    } else setError("");
  }

  if (!rows.length) return <Empty title="No contacts yet" icon={<Phone size={24} />}>The scan runs every hour and adds the recruiters of new jobs in your fields.</Empty>;

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Contacts" className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:px-0">
        {TABS.map((t) => (
          <button key={t.k} role="tab" aria-selected={tab === t.k} onClick={() => { setTab(t.k); setShown(PAGE); }}
            className={cn("shrink-0 rounded-full px-4 py-2 text-sm font-medium transition-colors", tab === t.k ? "bg-[var(--c-yellow)] text-[var(--c-ink)]" : "bg-[var(--glass)] text-muted hover:text-ink")}>
            {t.l} <span className="tabular opacity-80">{groups[t.k].length}</span>
          </button>
        ))}
      </div>
      {error && <p role="alert" className="text-sm text-rose">{error}</p>}
      {list.length === 0 && <Panel className="p-6 text-sm text-muted">{tab === "write" ? "You have written to everybody with a number. New ones arrive with the next scans." : "Nobody here right now."}</Panel>}
      <ul className="space-y-3">
        {list.slice(0, shown).map((r) => <Contact key={r.contact_key} r={r} again={tab === "again"} mark={mark} />)}
      </ul>
      {list.length > shown && (
        <button onClick={() => setShown((n) => n + PAGE)} className={cn(btn.base, btn.soft, "w-full")}>Show more ({list.length - shown})</button>
      )}
    </div>
  );
}

function Contact({ r, again, mark }: { r: ContactRow; again: boolean; mark: (r: ContactRow, s: HrContact["state"]) => void }) {
  const text = again ? r.followup_text : r.whatsapp_text;
  const chat = r.phone && r.on_whatsapp !== false && text ? whatsappUrl(r.phone, text) : null;
  return (
    <li className="glass rounded-[22px] p-4 md:p-5">
      <div className="flex flex-wrap items-start gap-3">
        <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[var(--stroke)] bg-[var(--glass)] font-display text-[15px]">{initials(r)}</span>
        <div className="min-w-0 flex-1 basis-52">
          <p className="font-semibold leading-snug">{r.name || r.company || "Hiring team"}{r.name && r.company && <span className="font-normal text-muted"> · {r.company}</span>}</p>
          <p className="mt-0.5 text-sm text-muted">{r.role}{r.city ? ` · ${r.city}` : ""}</p>
          <p className="mt-2 flex flex-wrap items-center gap-1.5">
            {r.score != null && <Chip tone={r.score >= 75 ? "good" : r.score >= 50 ? "amber" : undefined}>{r.score}% match</Chip>}
            {r.phone && r.on_whatsapp === false && <Chip>Call only</Chip>}
            {r.answered_at ? <Chip tone="good"><Check size={13} />Answered {timeAgo(r.answered_at)}</Chip> : r.mailed_at ? <Chip tone="lagoon">CV mailed {timeAgo(r.mailed_at)}</Chip> : null}
            {r.state === "messaged" && <Chip tone="violet">Messaged {timeAgo(r.messaged_at)}</Chip>}
            <span className="text-xs text-faint" suppressHydrationWarning>{timeAgo(r.first_seen)}</span>
          </p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          {chat && (
            <a href={chat} target="_blank" rel="noreferrer" onClick={() => mark(r, "messaged")} className={cn(btn.base, btn.primary, "min-h-11 flex-1 sm:flex-none")}>
              <MessageCircle size={16} /> {again ? "Follow up" : "WhatsApp"}
            </a>
          )}
          {r.phone && (
            <a href={`tel:+${r.phone}`} onClick={() => { if (!chat) mark(r, "messaged"); }} aria-label={`Call ${prettyPhone(r.phone)}`}
              className={cn(btn.base, btn.soft, "min-h-11 px-4", !chat && "flex-1 sm:flex-none")}><Phone size={16} />{!chat && "Call"}</a>
          )}
          {!r.phone && r.email && (
            <a href={gmailComposeUrl(r.email, r.email_subject ?? "", r.email_text ?? "")} target="_blank" rel="noreferrer" onClick={() => mark(r, "messaged")}
              className={cn(btn.base, r.mailed_at ? btn.soft : btn.primary, "min-h-11 flex-1 sm:flex-none")}><Mail size={16} /> {r.mailed_at ? "Write again" : "Email"}</a>
          )}
        </div>
      </div>
      <details className="group mt-3">
        <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-muted hover:text-ink">
          <ChevronDown size={16} className="transition-transform group-open:rotate-180" /> Messages and details
        </summary>
        <div className="mt-2 grid gap-3 md:grid-cols-2">
          <p className="text-sm text-muted md:col-span-2">
            {r.phone && <span className="tabular">{prettyPhone(r.phone)}</span>}{r.phone && r.email && " · "}{r.email && <span className="break-all">{r.email}</span>}
            {r.source && ` · from ${r.source}`}{r.job_id && <> · <Link href={`/jobs/${r.job_id}`} className="underline">View job</Link></>}
          </p>
          {r.whatsapp_text && <Text title="WhatsApp" text={r.whatsapp_text} />}
          {r.followup_text && <Text title="Follow-up, after 2 to 3 days" text={r.followup_text} />}
          {r.email_text && <Text title={`Email: ${r.email_subject ?? ""}`} text={r.email_text} />}
          <div className="flex flex-wrap items-start gap-2 md:col-span-2">
            {r.state === "messaged" && <button onClick={() => mark(r, "answered")} className={cn(btn.base, btn.soft, "py-2 text-sm")}><Check size={15} /> They answered</button>}
            {r.state === "new"
              ? <button onClick={() => mark(r, "done")} className={cn(btn.base, btn.soft, "py-2 text-sm")}>Not interested</button>
              : <button onClick={() => mark(r, "new")} className={cn(btn.base, btn.soft, "py-2 text-sm")}><RotateCcw size={15} /> Back to the list</button>}
          </div>
        </div>
      </details>
    </li>
  );
}

function Text({ title, text }: { title: string; text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* no clipboard: the text can be selected */ }
  }
  return (
    <div className="glass-flat rounded-2xl px-4 py-3">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-sm font-semibold">{title}</p>
        <button onClick={copy} className="inline-flex min-h-8 shrink-0 items-center gap-1 text-xs font-medium text-muted hover:text-ink">{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? "Copied" : "Copy"}</button>
      </div>
      <p className="mt-1 whitespace-pre-line break-words text-sm text-muted">{text}</p>
    </div>
  );
}
