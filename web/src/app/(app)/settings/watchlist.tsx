"use client";
import { useState } from "react";
import { Plus, Trash2, LoaderCircle, TriangleAlert, Building2 } from "lucide-react";
import { createClient } from "@/lib/db/client";
import type { Watch } from "@/lib/types";
import { ATS_LABEL, detectAts } from "@/lib/ats";
import { Panel, PanelTitle, btn } from "@/components/ui";
import { cn, timeAgo } from "@/lib/format";

export function Watchlist({ initial }: { initial: Watch[] }) {
  const [items, setItems] = useState(initial);
  const [company, setCompany] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const detected = url.trim() ? detectAts(url) : null;

  async function add() {
    setBusy(true); setMsg(null);
    const res = await fetch("/api/watchlist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ company, url }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg({ ok: false, text: data.error ?? "Couldn't add it." }); return; }
    setItems((x) => [data.entry, ...x]); setCompany(""); setUrl("");
    setMsg({ ok: true, text: `Added. ${data.open} open role${data.open === 1 ? "" : "s"} there now; matching ones arrive with the next scan.` });
  }
  async function remove(id: string) {
    const prev = items;
    setItems((x) => x.filter((i) => i.id !== id));
    const { error } = await createClient().from("watchlist").delete().eq("id", id);
    if (error) setItems(prev);
  }

  return (
    <Panel id="watchlist" className="p-5 md:p-6">
      <PanelTitle>Company watchlist</PanelTitle>
      <p className="max-w-2xl text-muted">
        Companies you want to work for. Each scan reads their careers page directly, so new roles reach you even if they never hit job boards.
        Paste the link of their jobs page; it works with Greenhouse, Lever, Ashby, Workable and SmartRecruiters.
      </p>
      <div className="mt-4 grid gap-2 md:grid-cols-[1fr_2fr_auto]">
        <input className="field" value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Company (optional)" aria-label="Company name" />
        <input className="field" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://jobs.lever.co/company" aria-label="Careers page link"
          onKeyDown={(e) => { if (e.key === "Enter" && url.trim()) add(); }} />
        <button onClick={add} disabled={busy || !url.trim()} className={cn(btn.base, btn.primary)}>
          {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Plus size={16} />} Watch
        </button>
      </div>
      <p className="mt-2 h-4 text-xs text-faint">
        {url.trim() ? (detected ? `${ATS_LABEL[detected.ats]} board “${detected.slug}”` : "Not a supported job board link yet") : ""}
      </p>
      {msg && <p className={cn("mt-1 text-sm", msg.ok ? "text-lagoon" : "text-rose")} role="status">{msg.text}</p>}

      <ul className="mt-4 space-y-2">
        {items.map((w) => (
          <li key={w.id} className="glass-flat flex items-center gap-3 rounded-2xl px-3 py-2.5">
            <Building2 size={16} className="shrink-0 text-lagoon" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{w.company}</p>
              <p className="truncate text-xs text-muted">
                {ATS_LABEL[w.ats]} · {w.slug}
                {w.last_count != null && ` · ${w.last_count} open`}
                {w.last_checked && ` · checked ${timeAgo(w.last_checked)}`}
              </p>
              {w.last_error && <p className="flex items-center gap-1 text-xs text-amber"><TriangleAlert size={12} />{w.last_error}</p>}
            </div>
            <button onClick={() => remove(w.id)} aria-label={`Stop watching ${w.company}`}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted hover:bg-[var(--glass-strong)] hover:text-rose">
              <Trash2 size={16} />
            </button>
          </li>
        ))}
        {!items.length && <li className="text-sm text-muted">No companies yet. Try a company you admire, e.g. their “Careers” → “Open roles” page.</li>}
      </ul>
    </Panel>
  );
}
