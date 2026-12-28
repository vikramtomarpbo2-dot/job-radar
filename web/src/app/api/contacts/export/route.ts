import { NextResponse } from "next/server";
import { requireOwnerApi } from "@/lib/db/server";
import { prettyPhone, shortDate } from "@/lib/format";
import type { HrContact } from "@/lib/types";

const COLUMNS: [string, (r: HrContact) => string | number | null | undefined][] = [
  ["Name", (r) => r.name], ["Company", (r) => r.company], ["Role", (r) => r.role], ["City", (r) => r.city],
  ["Phone", (r) => (r.phone ? prettyPhone(r.phone) : "")], ["On WhatsApp", (r) => (r.on_whatsapp == null ? "" : r.on_whatsapp ? "Yes" : "No, call")],
  ["Email", (r) => r.email], ["Match %", (r) => r.score], ["Status", (r) => ({ new: "To message", messaged: "Messaged", answered: "Answered", done: "Not interested" })[r.state]],
  ["Messaged on", (r) => shortDate(r.messaged_at)], ["Found on", (r) => shortDate(r.first_seen)], ["Found in", (r) => r.source],
  ["WhatsApp message", (r) => r.whatsapp_text], ["Follow-up", (r) => r.followup_text], ["Email subject", (r) => r.email_subject], ["Email text", (r) => r.email_text],
];

/** One CSV cell. A leading = + - @ would run as a formula in Excel, so it gets a quote in front. */
const cell = (v: string | number | null | undefined) => {
  const s = String(v ?? "");
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

/** Every HR contact as a file for Excel. */
export async function GET() {
  const auth = await requireOwnerApi();
  if ("error" in auth) return auth.error;
  const rows: HrContact[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await auth.supabase.from("hr_contacts").select("*").order("first_seen", { ascending: false }).order("contact_key").range(from, from + 999);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    rows.push(...((data ?? []) as HrContact[]));
    if ((data ?? []).length < 1000) break;
  }
  const lines = [COLUMNS.map(([h]) => cell(h)).join(","), ...rows.map((r) => COLUMNS.map(([, f]) => cell(f(r))).join(","))];
  const day = new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10);
  return new NextResponse("\uFEFF" + lines.join("\r\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="HR_contacts_${day}.csv"`, "Cache-Control": "no-store" },
  });
}
