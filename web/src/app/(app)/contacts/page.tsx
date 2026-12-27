import { ContactRound, Download } from "lucide-react";
import { createClient } from "@/lib/db/server";
import { chunks } from "@/lib/db/chunks";
import { PageHeader, btn } from "@/components/ui";
import { focus } from "@/lib/fields";
import { cn } from "@/lib/format";
import type { HrContact } from "@/lib/types";
import { Book, type ContactRow } from "./book";

export const metadata = { title: "HR contacts" };

type Mail = { job_id: string; state: string; sent_at: string | null; replied_at: string | null; followup_at: string | null };

export default async function ContactsPage() {
  const supabase = await createClient();
  const { data } = await supabase.from("hr_contacts").select("*").order("first_seen", { ascending: false }).limit(600);
  const rows = (data ?? []) as HrContact[];
  const ids = [...new Set(rows.map((r) => r.job_id).filter((x): x is string => Boolean(x)))];
  const parts = await Promise.all(chunks(ids).map((part) => supabase.from("outbox").select("job_id,state,sent_at,replied_at,followup_at").in("job_id", part)));
  const mails = new Map(parts.flatMap((p) => (p.data ?? []) as Mail[]).map((m) => [m.job_id, m]));
  const rank = (r: HrContact) => (r.score ?? 0) + (focus(r.role ?? "") ? 15 : 0) - ((r.country || "India") === "India" ? 0 : 20);
  const contacts: ContactRow[] = rows.map((r) => {
    const m = r.job_id ? mails.get(r.job_id) : undefined;
    return { ...r, mailed_at: m?.state === "sent" ? m.sent_at : null, answered_at: m?.replied_at ?? null };
  }).sort((a, b) => rank(b) - rank(a));
  const numbers = rows.filter((r) => r.phone && r.state === "new").length;

  return (
    <div className="space-y-5">
      <PageHeader icon={<ContactRound size={22} />} title="HR contacts"
        sub={rows.length ? `${numbers} with a number are waiting for your message. Each has a WhatsApp message, an email and a follow-up written for its job.`
          : "Recruiters' numbers and addresses from new postings appear here after the next scan."}
        aside={rows.length > 0 ? <a href="/api/contacts/export" className={cn(btn.base, btn.soft, "py-2 text-sm")}><Download size={15} /> Excel list</a> : undefined} />
      {/* eslint-disable-next-line react-hooks/purity -- server component, rendered per request */}
      <Book initial={contacts} now={Date.now()} />
    </div>
  );
}
