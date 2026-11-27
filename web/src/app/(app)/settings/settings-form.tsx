"use client";
import { useState } from "react";
import { Plus, Trash2, X, LoaderCircle, CircleCheck, TriangleAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { Settings, SearchConfig } from "@/lib/types";
import { Panel, PanelTitle, btn } from "@/components/ui";
import { cn, timeAgo } from "@/lib/format";

const COUNTRIES = [
  { v: "ae", l: "Gulf (UAE region, covers Oman)" }, { v: "in", l: "India" }, { v: "om", l: "Oman" },
  { v: "sa", l: "Saudi Arabia" }, { v: "qa", l: "Qatar" },
];
const JS_SITES = [{ v: "indeed", l: "Indeed" }, { v: "linkedin", l: "LinkedIn" }, { v: "bayt", l: "Bayt" }, { v: "glassdoor", l: "Glassdoor" }];
const JS_LOCS = [
  { name: "Oman", country: "oman", label: "Oman" }, { name: "United Arab Emirates", country: "united arab emirates", label: "UAE" },
  { name: "Saudi Arabia", country: "saudi arabia", label: "Saudi Arabia" }, { name: "Qatar", country: "qatar", label: "Qatar" },
  { name: "Kuwait", country: "kuwait", label: "Kuwait" }, { name: "Bahrain", country: "bahrain", label: "Bahrain" },
  { name: "India", country: "india", label: "India" },
];
const MODES = [
  { v: "approve", t: "I send each one myself", d: "AI writes the email in the job's Apply kit; you press Send in the app." },
  { v: "auto_score", t: "Ask me on Telegram (recommended)", d: "For strong matches with a recruiter email, AI drafts the email and Telegram shows it. Tap Send and it goes out from your Gmail with your CV." },
  { v: "full_auto", t: "Send automatically", d: "Strong matches with a recruiter email get the application straight away, no questions asked. Telegram tells you what was sent." },
] as const;

export function SettingsForm({ initial, status }: { initial: Settings; status: { ai: boolean; mail: boolean } }) {
  const [cfg, setCfg] = useState<SearchConfig>(initial.config ?? {});
  const [mode, setMode] = useState(initial.apply_mode);
  const [minAlert, setMinAlert] = useState(initial.min_alert_score);
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [err, setErr] = useState("");

  const js = cfg.jsearch?.queries ?? [];
  const az = cfg.adzuna?.queries ?? [];
  const ap = cfg.apply ?? {};
  const setAp = (patch: Partial<NonNullable<SearchConfig["apply"]>>) => setCfg((c) => ({ ...c, apply: { ...c.apply, ...patch } }));
  const jsp = cfg.jobspy ?? {};
  const setJsp = (patch: Partial<NonNullable<SearchConfig["jobspy"]>>) => setCfg((c) => ({ ...c, jobspy: { ...c.jobspy, ...patch } }));
  const jspKw = jsp.keywords ?? [];
  const jspLoc = jsp.locations ?? [];
  const jspSites = jsp.sites ?? ["indeed", "linkedin", "bayt"];
  const nk = cfg.naukri ?? {};
  const nq = nk.queries ?? [];
  const setNk = (patch: Partial<NonNullable<SearchConfig["naukri"]>>) => setCfg((c) => ({ ...c, naukri: { ...c.naukri, ...patch } }));
  const nkCost = nq.filter((q) => q.keywords.trim()).length * (nk.max_jobs ?? 25) * 30 * 0.0008;
  const f = cfg.filters ?? {};
  const setJs = (q: typeof js) => setCfg((c) => ({ ...c, jsearch: { ...c.jsearch, queries: q } }));
  const setAz = (q: typeof az) => setCfg((c) => ({ ...c, adzuna: { ...c.adzuna, queries: q } }));
  const setF = (patch: Partial<NonNullable<SearchConfig["filters"]>>) => setCfg((c) => ({ ...c, filters: { ...c.filters, ...patch } }));

  async function save() {
    setState("busy"); setErr("");
    const clean = {
      ...cfg,
      jsearch: { ...cfg.jsearch, queries: js.filter((q) => q.q.trim()) },
      adzuna: { ...cfg.adzuna, queries: az.filter((q) => q.what.trim()) },
      naukri: { ...cfg.naukri, queries: nq.filter((q) => q.keywords.trim()) },
      jobspy: { ...cfg.jobspy, keywords: jspKw.map((k) => k.trim()).filter(Boolean) },
    };
    const { error } = await createClient().from("settings")
      .update({ config: clean, apply_mode: mode, min_alert_score: minAlert, updated_at: new Date().toISOString() }).eq("id", 1);
    if (error) { setErr(error.message); setState("idle"); return; }
    setState("done"); setTimeout(() => setState("idle"), 2200);
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-6">
        <Panel className="p-5 md:p-6">
          <PanelTitle aside={<span className="text-xs text-faint">{js.length} searches, 1 request each per day</span>}>Google Jobs searches</PanelTitle>
          <p className="-mt-2 mb-4 text-sm text-muted">Covers LinkedIn, Indeed, Bayt, Glassdoor and company career sites. Write each like a Google search.</p>
          <ul className="space-y-2">
            {js.map((q, i) => (
              <li key={i} className="flex flex-col gap-2 sm:flex-row">
                <input className="field" value={q.q} placeholder="e.g. lean engineer jobs in Muscat, Oman"
                  onChange={(e) => setJs(js.map((x, k) => (k === i ? { ...x, q: e.target.value } : x)))} aria-label="Search" />
                <div className="flex gap-2">
                  <select className="field sm:w-56" value={q.country} onChange={(e) => setJs(js.map((x, k) => (k === i ? { ...x, country: e.target.value } : x)))} aria-label="Region">
                    {COUNTRIES.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}
                  </select>
                  <RemoveBtn onClick={() => setJs(js.filter((_, k) => k !== i))} />
                </div>
              </li>
            ))}
          </ul>
          <AddBtn onClick={() => setJs([...js, { q: "", country: "ae" }])}>Add search</AddBtn>
        </Panel>

        <Panel className="p-5 md:p-6">
          <PanelTitle>Adzuna searches (India)</PanelTitle>
          <ul className="space-y-2">
            {az.map((q, i) => (
              <li key={i} className="flex flex-col gap-2 sm:flex-row">
                <input className="field" value={q.what} placeholder="Keywords" aria-label="Keywords"
                  onChange={(e) => setAz(az.map((x, k) => (k === i ? { ...x, what: e.target.value } : x)))} />
                <div className="flex gap-2">
                  <input className="field sm:w-40" value={q.where ?? ""} placeholder="City (optional)" aria-label="City"
                    onChange={(e) => setAz(az.map((x, k) => (k === i ? { ...x, where: e.target.value } : x)))} />
                  <RemoveBtn onClick={() => setAz(az.filter((_, k) => k !== i))} />
                </div>
              </li>
            ))}
          </ul>
          <AddBtn onClick={() => setAz([...az, { what: "", country: "in" }])}>Add search</AddBtn>
        </Panel>

        <Panel className="p-5 md:p-6">
          <PanelTitle aside={
            <label className="flex items-center gap-2 text-sm text-muted">
              <input type="checkbox" className="accent-[var(--lagoon)]" checked={jsp.enabled !== false} onChange={(e) => setJsp({ enabled: e.target.checked })} /> On
            </label>}>Indeed, LinkedIn &amp; Bayt</PanelTitle>
          <p className="-mt-2 mb-4 text-sm text-muted">
            Free. Every keyword is searched in every country once a day ({jspKw.filter((k) => k.trim()).length * jspLoc.length} searches,
            up to {jspKw.filter((k) => k.trim()).length * jspLoc.length * (jsp.results_per_search ?? 40) * jspSites.length} postings a day before filtering).
          </p>
          <p className="mb-2 text-sm text-muted">Job boards</p>
          <div className="mb-4 flex flex-wrap gap-2">
            {JS_SITES.map((st) => {
              const on = jspSites.includes(st.v);
              return (
                <button key={st.v} type="button" aria-pressed={on}
                  onClick={() => setJsp({ sites: on ? jspSites.filter((x) => x !== st.v) : [...jspSites, st.v] })}
                  className={cn("rounded-full border px-3 py-1.5 text-sm", on ? "border-[var(--lagoon)] bg-[var(--glass-strong)] text-ink" : "border-[var(--stroke)] text-muted")}>
                  {st.l}
                </button>
              );
            })}
          </div>
          <p className="mb-2 text-sm text-muted">Countries</p>
          <div className="mb-4 flex flex-wrap gap-2">
            {JS_LOCS.map((lc) => {
              const on = jspLoc.some((x) => x.country === lc.country);
              return (
                <button key={lc.country} type="button" aria-pressed={on}
                  onClick={() => setJsp({ locations: on ? jspLoc.filter((x) => x.country !== lc.country) : [...jspLoc, lc] })}
                  className={cn("rounded-full border px-3 py-1.5 text-sm", on ? "border-[var(--lagoon)] bg-[var(--glass-strong)] text-ink" : "border-[var(--stroke)] text-muted")}>
                  {lc.label}
                </button>
              );
            })}
          </div>
          <p className="mb-2 text-sm text-muted">Keywords</p>
          <ul className="space-y-2">
            {jspKw.map((k, i) => (
              <li key={i} className="flex gap-2">
                <input className="field" value={k} placeholder="e.g. continuous improvement" aria-label="Keyword"
                  onChange={(e) => setJsp({ keywords: jspKw.map((x, j) => (j === i ? e.target.value : x)) })} />
                <RemoveBtn onClick={() => setJsp({ keywords: jspKw.filter((_, j) => j !== i) })} />
              </li>
            ))}
          </ul>
          <AddBtn onClick={() => setJsp({ keywords: [...jspKw, ""] })}>Add keyword</AddBtn>
          <p className="mt-3 text-xs text-faint">Glassdoor often blocks automated searches; leave it off unless the others aren&apos;t enough.</p>
        </Panel>

        <Panel className="p-5 md:p-6">
          <PanelTitle aside={
            <label className="flex items-center gap-2 text-sm text-muted">
              <input type="checkbox" className="accent-[var(--lagoon)]" checked={nk.enabled !== false} onChange={(e) => setNk({ enabled: e.target.checked })} /> On
            </label>}>Naukri searches</PanelTitle>
          <p className="-mt-2 mb-4 text-sm text-muted">
            Each keyword is searched once a day through Apify. Use precise role names; broad words like “5S” bring junk.
            Leave the city empty for all of India.
          </p>
          <ul className="space-y-2">
            {nq.map((q, i) => (
              <li key={i} className="flex flex-col gap-2 sm:flex-row">
                <input className="field" value={q.keywords} placeholder="e.g. Operational Excellence" aria-label="Naukri keywords"
                  onChange={(e) => setNk({ queries: nq.map((x, k) => (k === i ? { ...x, keywords: e.target.value } : x)) })} />
                <div className="flex gap-2">
                  <input className="field sm:w-40" value={q.location ?? ""} placeholder="City (optional)" aria-label="City"
                    onChange={(e) => setNk({ queries: nq.map((x, k) => (k === i ? { ...x, location: e.target.value } : x)) })} />
                  <RemoveBtn onClick={() => setNk({ queries: nq.filter((_, k) => k !== i) })} />
                </div>
              </li>
            ))}
          </ul>
          <AddBtn onClick={() => setNk({ queries: [...nq, { keywords: "" }] })}>Add keyword</AddBtn>
          <div className="mt-5 grid gap-4 sm:grid-cols-3">
            <label className="block text-sm text-muted">Jobs per keyword
              <input type="number" min={5} max={100} className="field mt-1.5" value={nk.max_jobs ?? 25}
                onChange={(e) => setNk({ max_jobs: Math.max(5, Math.min(100, Number(e.target.value) || 25)) })} />
            </label>
            <label className="block text-sm text-muted">Your experience (years)
              <input type="number" min={0} max={30} className="field mt-1.5" value={nk.experience ?? ""} placeholder="Any"
                onChange={(e) => setNk({ experience: e.target.value === "" ? null : Number(e.target.value) })} />
            </label>
            <label className="block text-sm text-muted">Posted within
              <select className="field mt-1.5" value={nk.freshness ?? 1} onChange={(e) => setNk({ freshness: Number(e.target.value) })}>
                {[1, 3, 7].map((d) => <option key={d} value={d}>{d === 1 ? "1 day" : `${d} days`}</option>)}
              </select>
            </label>
          </div>
          <p className={cn("mt-3 text-xs", nkCost > 4.5 ? "text-amber" : "text-faint")}>
            Up to ~${nkCost.toFixed(2)} a month of the free $5 Apify credit. Searches pause automatically at 90%.
            {nq.length > 8 && " More than 8 keywords: some share a time slot."}
          </p>
        </Panel>

        <Panel className="p-5 md:p-6">
          <PanelTitle>Filters</PanelTitle>
          <label className="block">
            <span className="text-sm text-muted">Hide roles asking for more than {f.max_experience_years ?? 3} years of experience</span>
            <input type="range" min={0} max={10} value={f.max_experience_years ?? 3} className="mt-2 w-full"
              onChange={(e) => setF({ max_experience_years: Number(e.target.value) })} />
          </label>
          <TagEditor label="Keep roles whose title mentions" tags={f.title_include ?? []} onChange={(t) => setF({ title_include: t })} />
          <TagEditor label="Always skip titles containing" tags={f.title_exclude ?? []} onChange={(t) => setF({ title_exclude: t })} tone="rose" />
        </Panel>
      </div>

      <div className="flex min-w-0 flex-col gap-6">
        <Panel strong className="p-5 md:p-6">
          <PanelTitle>How applications are sent</PanelTitle>
          <div className="space-y-2" role="radiogroup">
            {MODES.map((m) => (
              <label key={m.v} className={cn("glass-flat flex cursor-pointer gap-3 rounded-2xl p-3.5 hover-lift", mode === m.v && "border-[var(--lagoon)]")}>
                <input type="radio" name="mode" className="mt-1 accent-[var(--lagoon)]" checked={mode === m.v} onChange={() => setMode(m.v)} />
                <span><span className="block font-medium">{m.t}</span><span className="text-sm text-muted">{m.d}</span></span>
              </label>
            ))}
          </div>
          {mode !== "approve" && (
            <div className="mt-4 space-y-4">
              <label className="block">
                <span className="text-sm text-muted">Only for matches of {ap.min_score ?? 80}% or more</span>
                <input type="range" min={60} max={95} step={5} value={ap.min_score ?? 80} className="mt-2 w-full"
                  onChange={(e) => setAp({ min_score: Number(e.target.value) })} />
              </label>
              <label className="block">
                <span className="text-sm text-muted">At most {ap.daily_cap ?? 5} application{(ap.daily_cap ?? 5) === 1 ? "" : "s"} a day</span>
                <input type="range" min={1} max={15} value={ap.daily_cap ?? 5} className="mt-2 w-full"
                  onChange={(e) => setAp({ daily_cap: Number(e.target.value) })} />
              </label>
              <label className="block">
                <span className="text-sm text-muted">
                  Email finder: look up {ap.lookups_per_day ?? 1} compan{(ap.lookups_per_day ?? 1) === 1 ? "y" : "ies"} a day
                  {(ap.lookups_per_day ?? 1) === 0 ? " (off)" : ""} <span className="text-faint">· free Hunter plan ≈ 1 a day</span>
                </span>
                <input type="range" min={0} max={5} value={ap.lookups_per_day ?? 1} className="mt-2 w-full"
                  onChange={(e) => setAp({ lookups_per_day: Number(e.target.value) })} />
              </label>
              <p className="text-xs text-faint">
                Always skipped: postings without a recruiter email, nationals-only roles, and any company you emailed in the last 30 days.
                Emails go out from your Gmail with the CV on your Profile attached.
              </p>
            </div>
          )}
        </Panel>

        <Panel className="p-5 md:p-6">
          <PanelTitle>Telegram alerts</PanelTitle>
          <label className="block">
            <span className="text-sm text-muted">Only alert me for matches of {minAlert}% or more{minAlert === 0 ? " (all new jobs)" : ""}</span>
            <input type="range" min={0} max={90} step={5} value={minAlert} className="mt-2 w-full" onChange={(e) => setMinAlert(Number(e.target.value))} />
          </label>
          <p className="mt-2 text-xs text-faint">Every job still appears here on the dashboard.</p>
        </Panel>

        <Panel className="p-5 md:p-6">
          <PanelTitle>Connections</PanelTitle>
          <ul className="space-y-3 text-sm">
            <Status ok label="Job database" detail="Connected" />
            <Status ok={status.ai} label="AI matching (Gemini)" detail={status.ai ? "Connected" : "Add GEMINI_API_KEY in Vercel environment variables"} />
            <Status ok={initial.mail_ok === true} label="Gmail sending (Telegram + automatic)"
              detail={initial.mail_ok ? `Working, checked ${timeAgo(initial.mail_checked_at)}`
                : initial.mail_error ?? "Add GMAIL_USER and GMAIL_APP_PASSWORD in GitHub → Settings → Secrets"} />
            <Status ok={status.mail} label="Instant send from the app" detail={status.mail ? "Connected"
              : "Optional: add the same two values in Vercel. Without them, Send queues the email for the next hourly scan."} />
          </ul>
        </Panel>

        <div className="glass sticky bottom-24 z-30 flex items-center gap-3 rounded-[22px] p-3 md:static">
          <button onClick={save} disabled={state === "busy"} className={cn(btn.base, btn.primary, "flex-1")}>
            {state === "busy" && <LoaderCircle size={16} className="animate-spin" />} Save settings
          </button>
          {state === "done" && <span className="flex items-center gap-1.5 pr-2 text-sm text-lagoon"><CircleCheck size={16} /> Saved</span>}
          {err && <span className="text-sm text-rose">{err}</span>}
        </div>
      </div>
    </div>
  );
}

function Status({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <li className="flex gap-3">
      {ok ? <CircleCheck size={18} className="mt-0.5 shrink-0 text-lagoon" /> : <TriangleAlert size={18} className="mt-0.5 shrink-0 text-amber" />}
      <span><span className="block">{label}</span><span className="text-muted">{detail}</span></span>
    </li>
  );
}

function TagEditor({ label, tags, onChange, tone }: { label: string; tags: string[]; onChange: (t: string[]) => void; tone?: "rose" }) {
  const [v, setV] = useState("");
  const add = () => { const t = v.trim().toLowerCase(); if (t && !tags.includes(t)) onChange([...tags, t]); setV(""); };
  return (
    <div className="mt-5">
      <span className="text-sm text-muted">{label}</span>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {tags.map((t) => (
          <span key={t} className="glass-flat inline-flex items-center gap-1 rounded-full py-1 pl-3 pr-1.5 text-sm"
            style={tone ? { color: "var(--rose)" } : undefined}>
            {t}
            <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))} className="rounded-full p-0.5 text-faint hover:text-ink"><X size={14} /></button>
          </span>
        ))}
      </div>
      <input className="field mt-2" value={v} onChange={(e) => setV(e.target.value)} placeholder="Type and press Enter"
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
    </div>
  );
}

function RemoveBtn({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="Remove search"
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-[var(--glass-strong)] hover:text-rose">
      <Trash2 size={17} />
    </button>
  );
}

function AddBtn({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={cn(btn.base, btn.ghost, "mt-3")}>
      <Plus size={16} /> {children}
    </button>
  );
}
