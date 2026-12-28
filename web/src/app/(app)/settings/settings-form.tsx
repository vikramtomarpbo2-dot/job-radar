"use client";
import { useState } from "react";
import { X, LoaderCircle, CircleCheck, TriangleAlert, Plus, Briefcase, Wrench, Building2, MapPin, Radio, ChevronDown, Check } from "lucide-react";
import { createClient } from "@/lib/db/client";
import type { Settings, SearchConfig } from "@/lib/types";
import { Panel, PanelTitle, btn } from "@/components/ui";
import { cn, isAhead, timeAgo } from "@/lib/format";
import { LOCATION_GROUPS, PRIORITIES, ROLE_SUGGESTIONS, SKILL_SUGGESTIONS, SOURCES, BOARDS, DEFAULT_BUDGET, SCALE_BUDGET, coverage, seedFromLegacy, type Loc, type UniversalSearch } from "@/lib/search";

const MODES = [
  { v: "approve", t: "I send each one myself", d: "AI writes the email in the job's Apply kit; you press Send in the app." },
  { v: "auto_score", t: "Ask me on Telegram (recommended)", d: "For strong matches with a recruiter email, AI drafts the email and Telegram shows it. Tap Send and it goes out from your Gmail with your CV." },
  { v: "full_auto", t: "Send automatically", d: "Jobs that fit the rule below and have a recruiter email get the application straight away, no questions asked. Telegram tells you what was sent." },
] as const;

const REPLY_DEFAULTS = { auto: true, based_in: "Oman", utc_offset: 4, from: "09:00", to: "17:30" };
const COUNTRIES: [string, number][] = [["Oman", 4], ["India", 5.5], ["UAE", 4], ["Saudi Arabia", 3], ["Qatar", 3], ["Kuwait", 3], ["Bahrain", 3]];

export function SettingsForm({ initial, status, suggest }: {
  initial: Settings; status: { ai: boolean; mail: boolean }; suggest: { skills: string[]; companies: string[] };
}) {
  const [cfg, setCfg] = useState<SearchConfig>(initial.config ?? {});
  const [search, setSearch] = useState<UniversalSearch>(() => (initial.config?.search as UniversalSearch | undefined) ?? seedFromLegacy(initial.config ?? {}));
  const [mode, setMode] = useState(initial.apply_mode);
  const [minAlert, setMinAlert] = useState(initial.min_alert_score);
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [err, setErr] = useState("");
  const fresh = !initial.config?.search;

  const ap = cfg.apply ?? {};
  const setAp = (patch: Partial<NonNullable<SearchConfig["apply"]>>) => setCfg((c) => ({ ...c, apply: { ...c.apply, ...patch } }));
  const mine = ap.rule === "my_fields" || ap.rule === "fresher_pay";
  const rep = { ...REPLY_DEFAULTS, ...cfg.replies };
  const setRep = (patch: Partial<NonNullable<SearchConfig["replies"]>>) => setCfg((c) => ({ ...c, replies: { ...REPLY_DEFAULTS, ...c.replies, ...patch } }));
  const f = cfg.filters ?? {};
  const setF = (patch: Partial<NonNullable<SearchConfig["filters"]>>) => setCfg((c) => ({ ...c, filters: { ...c.filters, ...patch } }));
  const setPart = <K extends "jsearch" | "naukri" | "jobspy" | "adzuna" | "gmail" | "boards" | "careers">(k: K, patch: Partial<NonNullable<SearchConfig[K]>>) =>
    setCfg((c) => ({ ...c, [k]: { ...(c[k] as object), ...patch } }));
  const sites = cfg.jobspy?.sites ?? ["indeed", "linkedin"];
  const JOBSPY: Record<string, string> = { linkedin: "linkedin", indeed: "indeed", glassdoor: "glassdoor", bayt: "bayt", naukri_free: "naukri" };
  const off = cfg.boards?.off ?? [];
  const on = (k: string) => k in JOBSPY
    ? cfg.jobspy?.enabled !== false && sites.includes(JOBSPY[k])
    : BOARDS.includes(k) ? cfg.boards?.enabled !== false && !off.includes(k)
    : (cfg[k as "jsearch"] as { enabled?: boolean } | undefined)?.enabled !== false;
  function toggleSource(k: string) {
    if (k in JOBSPY) {
      const site = JOBSPY[k];
      const next = sites.includes(site) ? sites.filter((x) => x !== site) : [...sites, site];
      setPart("jobspy", { sites: next, enabled: next.length > 0 });
    } else if (BOARDS.includes(k)) setPart("boards", { enabled: true, off: on(k) ? [...off, k] : off.filter((x) => x !== k) });
    else setPart(k as "jsearch", { enabled: !on(k) });
  }
  const scale = Boolean(cfg.scale?.enabled);
  const setScale = (patch: Partial<NonNullable<SearchConfig["scale"]>>) => setCfg((c) => ({ ...c, scale: { ...c.scale, ...patch } }));
  const cov = coverage(search, cfg, scale);
  const days = search.posted_days ?? 1;

  async function save() {
    setState("busy"); setErr("");
    const clean = { ...cfg, search: { ...search, roles: tidy(search.roles), skills: tidy(search.skills), companies: tidy(search.companies) } };
    const { error } = await createClient().from("settings")
      .update({ config: clean, apply_mode: mode, min_alert_score: minAlert, updated_at: new Date().toISOString() }).eq("id", 1);
    if (error) { setErr(error.message); setState("idle"); return; }
    setState("done"); setTimeout(() => setState("idle"), 2200);
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-6">
        <Panel strong id="roles" className="p-5 md:p-6">
          <PanelTitle aside={<span className="rounded-full bg-[var(--glass)] px-3 py-1 text-xs font-medium text-muted">One search for every source</span>}>
            What you&apos;re looking for
          </PanelTitle>
          {fresh && (
            <p className="-mt-1 mb-4 rounded-2xl bg-[color-mix(in_srgb,var(--c-yellow)_12%,transparent)] px-4 py-3 text-sm">
              Filled in from your old per-source searches. Check it and press <b>Save settings</b>: from then on every source uses only this.
            </p>
          )}
          <Picker icon={<Briefcase size={16} />} label="Roles / designations" values={search.roles} suggestions={ROLE_SUGGESTIONS}
            placeholder="e.g. Process Engineer" onChange={(roles) => setSearch((x) => ({ ...x, roles }))} />
          <Picker icon={<Wrench size={16} />} label="Skills" values={search.skills} suggestions={[...new Set([...suggest.skills, ...SKILL_SUGGESTIONS])]}
            placeholder="e.g. Kaizen" onChange={(skills) => setSearch((x) => ({ ...x, skills }))} />
          <Picker icon={<Building2 size={16} />} label="Companies" values={search.companies} suggestions={suggest.companies}
            placeholder="e.g. Bosch" onChange={(companies) => setSearch((x) => ({ ...x, companies }))}
            hint="Searched by name, and their postings are always kept, whatever the title." />
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-semibold">Experience I have
              <select className="field mt-1.5" value={search.max_experience ?? ""}
                onChange={(e) => setSearch((x) => ({ ...x, max_experience: e.target.value === "" ? null : Number(e.target.value) }))}>
                <option value="0">Fresher (0 years)</option>
                <option value="1">Up to 1 year</option>
                <option value="2">Up to 2 years</option>
                <option value="3">Up to 3 years</option>
                <option value="5">Up to 5 years</option>
                <option value="">Don&apos;t filter by experience</option>
              </select>
              <span className="mt-1 block text-xs font-normal text-faint">Roles asking for more than this are skipped.</span>
            </label>
            <button type="button" role="switch" aria-checked={Boolean(search.any_fresher)} onClick={() => setSearch((x) => ({ ...x, any_fresher: !x.any_fresher }))}
              className="flex items-center gap-3 rounded-[20px] bg-[var(--glass)] px-4 py-3 text-left">
              <span className="min-w-0 flex-1"><span className="block text-sm font-bold">Open to any entry-level job</span>
                <span className="block text-xs text-muted">Also keep fresher / trainee / 0-1 year roles outside the list above. Your roles still rank first.</span></span>
              <span className={cn("relative h-6 w-11 shrink-0 rounded-full transition-colors", search.any_fresher ? "bg-[var(--lagoon)]" : "bg-[var(--glass-strong)]")}>
                <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all", search.any_fresher ? "left-[22px]" : "left-0.5")} />
              </span>
            </button>
          </div>
        </Panel>

        <Panel id="where" className="p-5 md:p-6">
          <PanelTitle aside={<span className="text-xs text-faint">{search.locations.length} selected</span>}>Where</PanelTitle>
          <Locations value={search.locations} onChange={(locations) => setSearch((x) => ({ ...x, locations }))} />
        </Panel>

        <Panel id="sources" className="p-5 md:p-6">
          <PanelTitle>Sources</PanelTitle>
          <div className="flex flex-wrap gap-2">
            {SOURCES.map((src) => (
              <button key={src.k} type="button" aria-pressed={on(src.k)} onClick={() => toggleSource(src.k)} title={src.d}
                className={cn("inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium transition-colors",
                  on(src.k) ? "bg-[var(--c-yellow)] text-[var(--c-ink)]" : "bg-[var(--glass)] text-muted hover:text-ink")}>
                {on(src.k) && <Check size={14} />}{src.l}
              </button>
            ))}
          </div>
          <label className="mt-5 flex flex-wrap items-center gap-3 text-sm text-muted">
            Posted within
            {[1, 3, 7].map((d) => (
              <button key={d} type="button" onClick={() => setSearch((x) => ({ ...x, posted_days: d }))} aria-pressed={days === d}
                className={cn("rounded-full px-3.5 py-1.5 font-medium", days === d ? "bg-[var(--btn2-bg)] text-[var(--btn2-fg)]" : "bg-[var(--glass)]")}>
                {d === 1 ? "1 day" : `${d} days`}
              </button>
            ))}
          </label>
          <ul className="mt-5 grid gap-2 text-sm sm:grid-cols-2">
            <Cov name="Google Jobs" c={cov.jsearch} off={!on("jsearch")} />
            <Cov name="LinkedIn · Indeed · Naukri (free)" c={cov.jobspy} off={!on("linkedin") && !on("indeed") && !on("naukri_free") && !on("glassdoor") && !on("bayt")} />
            <Cov name="Naukri (Apify)" c={cov.naukri} off={!on("naukri")} india />
            <Cov name="Adzuna" c={cov.adzuna} off={!on("adzuna")} india />
            <Cov name="Foundit, Shine, Apna and the other boards" c={cov.boards} off={!BOARDS.some(on)} india />
          </ul>
          <p className="mt-4 rounded-2xl bg-[color-mix(in_srgb,var(--lagoon)_10%,transparent)] px-4 py-3 text-sm">
            ≈ <b className="tabular">{cov.estimate.toLocaleString("en-US")}</b> postings scanned a day before duplicates are removed.
          </p>
          <p className="mt-3 text-xs text-faint">
            Each role, skill or company is searched in each location. Sources with a limit search a fixed number a day and take turns,
            so a long list is still fully covered in a few days. Adzuna, Naukri, the other boards and the company career sites only cover India.
          </p>
        </Panel>

        <Panel className="p-5 md:p-6">
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between">
              <span className="font-display text-[19px] md:text-[21px]">Advanced</span>
              <ChevronDown size={18} className="text-muted transition-transform group-open:rotate-180" />
            </summary>
            <div className="mt-4 space-y-5">
              <label className="block">
                <span className="text-sm text-muted">Hide roles asking for more than {f.max_experience_years ?? 3} years of experience</span>
                <input type="range" min={0} max={15} value={f.max_experience_years ?? 3} className="mt-2 w-full"
                  onChange={(e) => setF({ max_experience_years: Number(e.target.value) })} />
              </label>
              <TagEditor label="Always skip titles containing" tags={f.title_exclude ?? []} onChange={(t) => setF({ title_exclude: t })} tone="rose" />
              <TagEditor label="Also keep titles that mention (besides your roles and skills)" tags={f.title_include ?? []} onChange={(t) => setF({ title_include: t })} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Num label="Google Jobs searches a day" hint="Each uses 1 RapidAPI request" value={cfg.jsearch?.daily ?? DEFAULT_BUDGET.jsearch} min={1} max={30}
                  onChange={(v) => setPart("jsearch", { daily: v })} />
                <Num label="LinkedIn · Indeed searches a day" hint="Free; more = longer scans" value={cfg.jobspy?.daily ?? DEFAULT_BUDGET.jobspy} min={8} max={120}
                  onChange={(v) => setPart("jobspy", { daily: v })} />
                <Num label="Naukri searches a day" hint="The $5 monthly Apify credit is spread evenly over them"
                  value={cfg.naukri?.daily ?? DEFAULT_BUDGET.naukri} min={1} max={20} onChange={(v) => setPart("naukri", { daily: v })} />
                <Num label="Adzuna searches per scan" hint="8 scans a day; free limit 250 calls a day" value={cfg.adzuna?.daily ?? DEFAULT_BUDGET.adzuna} min={1} max={25}
                  onChange={(v) => setPart("adzuna", { daily: v })} />
                <label className="block text-sm text-muted">Your experience on Naukri (years)
                  <input type="number" min={0} max={30} className="field mt-1.5" value={cfg.naukri?.experience ?? ""} placeholder="Any"
                    onChange={(e) => setPart("naukri", { experience: e.target.value === "" ? null : Number(e.target.value) })} />
                </label>
              </div>
            </div>
          </details>
        </Panel>
      </div>

      <div className="flex min-w-0 flex-col gap-6">
        <Panel strong className="p-5 md:p-6">
          <PanelTitle aside={<button type="button" role="switch" aria-checked={scale} onClick={() => setScale({ enabled: !scale })}
            className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors", scale ? "bg-[var(--lagoon)]" : "bg-[var(--glass-strong)]")}>
            <span className={cn("absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all", scale ? "left-[22px]" : "left-0.5")} /></button>}>
            Free max
          </PanelTitle>
          <p className="-mt-2 text-sm text-muted">
            Searches every hour instead of every 3 hours, {SCALE_BUDGET.jobspy} LinkedIn / Indeed / Naukri searches a day and Adzuna&apos;s full free limit.
            Every role is also searched once a day across India and on eight more job sites, and about 700 employers&apos; own career sites are read.
            Target: 75,000 postings a day, with scans on your AWS.
          </p>
          <div className="mt-4">
            <span className="text-sm text-muted">Your AWS Amplify plan</span>
            <div className="mt-2 flex flex-wrap gap-2">
              {([["free", "Free, 100 database hours a month"], ["pro", "Pro, 300 hours"]] as const).map(([v, l]) => (
                <button key={v} type="button" aria-pressed={(cfg.scale?.aws_plan ?? "free") === v} onClick={() => setScale({ aws_plan: v })}
                  className={cn("rounded-full px-3.5 py-1.5 text-sm transition-colors", (cfg.scale?.aws_plan ?? "free") === v ? "bg-[var(--lagoon)] text-white" : "bg-[var(--glass)] text-muted hover:text-ink")}>{l}</button>
              ))}
            </div>
            <p className="mt-2 text-xs text-faint">On the free plan AWS pauses the database when the hours are used, so scans become fewer before that happens.</p>
          </div>
        </Panel>

        <Panel strong id="sending" className="p-5 md:p-6">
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
              <div>
                <span className="text-sm text-muted">Who to apply to</span>
                <div className="mt-2 flex flex-wrap gap-2">
                  {([["my_fields", "My fields, then any-graduate jobs"], ["score", "Strong matches only"]] as const).map(([v, l]) => {
                    const cur = (mine ? "my_fields" : "score") === v;
                    return (
                      <button key={v} type="button" onClick={() => setAp({ rule: v })}
                        className={cn("rounded-full px-3.5 py-1.5 text-sm transition-colors", cur ? "bg-[var(--lagoon)] text-white" : "bg-[var(--glass)] text-muted hover:text-ink")}>
                        {l}
                      </button>
                    );
                  })}
                </div>
              </div>
              {mine ? (
                <>
                  <p className="rounded-2xl bg-[var(--glass)] px-4 py-3 text-sm text-muted">
                    First business analysis, consulting, operations, process improvement, project coordination, strategy and data / MIS / Excel
                    jobs, then mechanical / production, India before abroad. Then
                    entry-level jobs open to any graduate, at most 20% of the day. Never sales, telecalling, freight, logistics or store jobs,
                    jobs that need another degree or a licence, or that are only for women or nationals.
                  </p>
                  <label className="block">
                    <span className="text-sm text-muted">Asking for up to {ap.max_experience_years ?? 3} year{(ap.max_experience_years ?? 3) === 1 ? "" : "s"} of experience</span>
                    <input type="range" min={0} max={8} value={ap.max_experience_years ?? 3} className="mt-2 w-full"
                      onChange={(e) => setAp({ max_experience_years: Number(e.target.value) })} />
                  </label>
                  <label className="block">
                    <span className="text-sm text-muted">Paying ₹{((ap.min_monthly_inr ?? 35000) / 1000).toFixed(0)}k+ a month, when the job shows its pay</span>
                    <input type="range" min={15000} max={100000} step={5000} value={ap.min_monthly_inr ?? 35000} className="mt-2 w-full"
                      onChange={(e) => setAp({ min_monthly_inr: Number(e.target.value) })} />
                  </label>
                  <label className="flex items-center gap-2 text-sm text-muted">
                    <input type="checkbox" className="accent-[var(--lagoon)]" checked={ap.include_unlisted_salary ?? true}
                      onChange={(e) => setAp({ include_unlisted_salary: e.target.checked })} />
                    Also apply when the job doesn&apos;t show a salary
                  </label>
                </>
              ) : (
                <label className="block">
                  <span className="text-sm text-muted">Only for matches of {ap.min_score ?? 80}% or more</span>
                  <input type="range" min={60} max={95} step={5} value={ap.min_score ?? 80} className="mt-2 w-full"
                    onChange={(e) => setAp({ min_score: Number(e.target.value) })} />
                </label>
              )}
              <label className="block">
                <span className="text-sm text-muted">
                  At most {ap.daily_cap ?? 5} application{(ap.daily_cap ?? 5) === 1 ? "" : "s"} a day
                  {(ap.daily_cap ?? 5) > 100 && <span className="text-faint"> · starts at 100 and grows by 50 a day, so Gmail doesn&apos;t take it for spam</span>}
                </span>
                <input type="range" min={1} max={350} value={ap.daily_cap ?? 5} className="mt-2 w-full"
                  onChange={(e) => setAp({ daily_cap: Number(e.target.value) })} />
              </label>
              <label className="block">
                <span className="text-sm text-muted">
                  Hunter lookups for recruiter emails: {(ap.lookups_per_day ?? 1) === 0 ? "off" : `${ap.lookups_per_day ?? 1} a day`}
                  <span className="text-faint"> · on top of the company websites each scan reads for free</span>
                </span>
                <input type="range" min={0} max={5} value={ap.lookups_per_day ?? 1} className="mt-2 w-full"
                  onChange={(e) => setAp({ lookups_per_day: Number(e.target.value) })} />
              </label>
              <div>
                <span className="text-sm text-muted">CV attached to each application</span>
                <div className="mt-2 flex flex-wrap gap-2">
                  {([["uploaded", "My uploaded CV"], ["tailored", "AI-tailored CV for each job"]] as const).map(([v, l]) => {
                    const cur = (ap.cv_mode ?? "tailored") === v;
                    return (
                      <button key={v} type="button" aria-pressed={cur} onClick={() => setAp({ cv_mode: v })}
                        className={cn("rounded-full px-3.5 py-1.5 text-sm font-medium", cur ? "bg-[var(--c-yellow)] text-[var(--c-ink)]" : "bg-[var(--glass)] text-muted hover:text-ink")}>
                        {l}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1 text-xs text-faint">Tailored: a clean one-page PDF written for the job from your CV text. Anything your CV doesn&apos;t show (a tool, a number, an employer) is taken out. If it can&apos;t be made, your uploaded CV is attached.</p>
              </div>
              <p className="text-xs text-faint">
                Always skipped: postings without a recruiter email, nationals-only roles, and any company you emailed in the last 30 days.
                Emails go out from your Gmail while the recruiter is at work, with a pause between them: 400 in 24 hours at most, follow-ups
                and answers included. Gmail blocks a mailbox for a day at 500. More bounces mean fewer mails the next day.
              </p>
            </div>
          )}
        </Panel>

        <Panel id="replies" className="p-5 md:p-6">
          <PanelTitle aside={<button type="button" role="switch" aria-checked={rep.auto} aria-label="Answer recruiters automatically" onClick={() => setRep({ auto: !rep.auto })}
            className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors", rep.auto ? "bg-[var(--lagoon)]" : "bg-[var(--glass-strong)]")}>
            <span className={cn("absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all", rep.auto ? "left-[22px]" : "left-0.5")} /></button>}>
            Automatic replies
          </PanelTitle>
          <p className="-mt-2 text-sm text-muted">
            Reads every recruiter&apos;s email each hour. Asked to come in? It offers an online interview on the next working day, in the hours
            below. Asked for salary, notice period or location? It answers from <a href="/profile" className="underline">Profile → Autofill</a>.
            Offers, documents and anything about money are left to you.
          </p>
          {rep.auto && (
            <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <label className="col-span-2 text-muted">I&apos;m in
                <select className="field mt-1.5" value={rep.based_in}
                  onChange={(e) => setRep({ based_in: e.target.value, utc_offset: COUNTRIES.find(([c]) => c === e.target.value)?.[1] ?? 4 })}>
                  {COUNTRIES.map(([c]) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label className="text-muted">Free from
                <input type="time" className="field mt-1.5" value={rep.from} onChange={(e) => e.target.value && setRep({ from: e.target.value })} />
              </label>
              <label className="text-muted">until
                <input type="time" className="field mt-1.5" value={rep.to} onChange={(e) => e.target.value && setRep({ to: e.target.value })} />
              </label>
            </div>
          )}
          <p className="mt-3 text-xs text-faint">Times are where you are; recruiters see their own time too. Interviews in the country you&apos;re in are left to you.</p>
        </Panel>

        <Panel className="p-5 md:p-6">
          <PanelTitle>Telegram alerts</PanelTitle>
          <label className="block">
            <span className="text-sm text-muted">Only alert me for matches of {minAlert}% or more{minAlert === 0 ? " (all new jobs)" : ""}</span>
            <input type="range" min={0} max={90} step={5} value={minAlert} className="mt-2 w-full" onChange={(e) => setMinAlert(Number(e.target.value))} />
          </label>
          <p className="mt-2 text-xs text-faint">Every job still appears here on the dashboard.</p>
          <p className="mt-5 text-sm text-muted">WhatsApp digest</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {([["morning", "Once a day, 8 AM"], ["every_scan", "Every scan with matches"], ["off", "Off"]] as const).map(([v, l]) => {
              const cur = (cfg.whatsapp?.when ?? "morning") === v;
              return (
                <button key={v} type="button" aria-pressed={cur} onClick={() => setCfg((c) => ({ ...c, whatsapp: { ...c.whatsapp, when: v } }))}
                  className={cn("rounded-full px-3.5 py-1.5 text-sm font-medium", cur ? "bg-[var(--c-yellow)] text-[var(--c-ink)]" : "bg-[var(--glass)] text-muted hover:text-ink")}>
                  {l}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-faint">Sent by your <a href="#whatsapp" className="underline">WhatsApp phone bot</a> (free, so &ldquo;Every scan&rdquo; is fine) or the WhatsApp secrets in GitHub. Nothing is sent overnight except the 8 AM digest.</p>
        </Panel>

        <Panel id="connections" className="p-5 md:p-6">
          <PanelTitle>Connections</PanelTitle>
          <ul className="space-y-3 text-sm">
            <Status ok label="Job database" detail="Connected" />
            <Status ok={status.ai} label="AI on the website (Gemini, then Groq)" detail={status.ai ? "Connected" : "Add GEMINI_API_KEY to the app’s environment variables"} />
            <Status ok={initial.mail_ok === true} label="Gmail sending (Telegram + automatic)"
              detail={isAhead(initial.mail_paused_until) ? "Gmail asked for a break: mails go on by themselves later"
                : initial.mail_ok ? `Working, checked ${timeAgo(initial.mail_checked_at)}`
                : initial.mail_error ?? "Add GMAIL_USER and GMAIL_APP_PASSWORD in GitHub → Settings → Secrets"} />
            <Status ok={status.mail} label="Instant send from the app" detail={status.mail ? "Connected"
              : "Optional: add the same two values to the app’s environment variables. Without them, Send queues the email for the next hourly scan."} />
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


const tidy = (xs: string[]) => [...new Map(xs.map((x) => [x.trim().toLowerCase(), x.trim()])).values()].filter(Boolean);

function Picker({ icon, label, values, suggestions, onChange, placeholder, hint }: {
  icon: React.ReactNode; label: string; values: string[]; suggestions: string[]; onChange: (v: string[]) => void; placeholder: string; hint?: string;
}) {
  const [v, setV] = useState("");
  const has = (t: string) => values.some((x) => x.toLowerCase() === t.toLowerCase());
  const add = (t: string) => { t = t.trim(); if (t && !has(t)) onChange([...values, t]); setV(""); };
  const left = suggestions.filter((t) => !has(t) && (!v || t.toLowerCase().includes(v.toLowerCase()))).slice(0, 10);
  return (
    <div className="mt-5 first-of-type:mt-0">
      <p className="mb-2 flex items-center gap-2 text-sm font-semibold"><span className="grid h-7 w-7 place-items-center rounded-full bg-[var(--glass)]">{icon}</span>{label}
        <span className="font-normal text-faint">{values.length || ""}</span></p>
      <div className="flex flex-wrap gap-1.5">
        {values.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-full bg-[var(--c-yellow)] py-1.5 pl-3.5 pr-1.5 text-sm font-medium text-[var(--c-ink)]">
            {t}
            <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(values.filter((x) => x !== t))} className="rounded-full p-0.5 hover:bg-black/10"><X size={14} /></button>
          </span>
        ))}
      </div>
      <input className="field mt-2" value={v} onChange={(e) => setV(e.target.value)} placeholder={`${placeholder}, then Enter`}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(v); } }} aria-label={label} />
      {left.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {left.map((t) => (
            <button key={t} type="button" onClick={() => add(t)}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--glass)] px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:text-ink">
              <Plus size={12} />{t}
            </button>
          ))}
        </div>
      )}
      {hint && <p className="mt-2 text-xs text-faint">{hint}</p>}
    </div>
  );
}

function Locations({ value, onChange }: { value: Loc[]; onChange: (v: Loc[]) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const has = (country: string, city: string) => value.some((l) => l.country === country && l.city === city);
  const toggle = (country: string, city: string) =>
    onChange(has(country, city) ? value.filter((l) => !(l.country === country && l.city === city)) : [...value, { country, city }]);
  return (
    <div className="space-y-2">
      {LOCATION_GROUPS.map((g) => {
        const cities = value.filter((l) => l.country === g.country && l.city).length;
        const whole = has(g.country, "");
        const expanded = open === g.country || cities > 0;
        return (
          <div key={g.country} className="rounded-[22px] bg-[var(--glass)] p-2">
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => toggle(g.country, "")} aria-pressed={whole}
                className={cn("inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition-colors",
                  whole ? "bg-[var(--c-yellow)] text-[var(--c-ink)]" : "bg-[var(--surface)] text-ink hover:bg-[var(--glass-strong)]")}>
                <MapPin size={14} />{whole ? `All of ${g.country}` : g.country}
              </button>
              <button type="button" onClick={() => setOpen(open === g.country ? null : g.country)}
                className="ml-auto inline-flex items-center gap-1 rounded-full px-3 py-2 text-xs font-medium text-muted hover:text-ink">
                {cities ? `${cities} cit${cities === 1 ? "y" : "ies"}` : "Pick cities"}
                <ChevronDown size={14} className={cn("transition-transform", expanded && "rotate-180")} />
              </button>
            </div>
            {expanded && (
              <div className="flex flex-wrap gap-1.5 px-1 pb-1 pt-2">
                {g.cities.map((c) => (
                  <button key={c} type="button" onClick={() => toggle(g.country, c)} aria-pressed={has(g.country, c)}
                    className={cn("rounded-full px-3 py-1.5 text-sm transition-colors",
                      has(g.country, c) ? "bg-[var(--btn2-bg)] font-medium text-[var(--btn2-fg)]" : "bg-[var(--surface)] text-muted hover:text-ink")}>
                    {c}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <p className="text-xs text-faint">Pick a whole country, specific cities, or both. Every role, skill and company is searched in each one.</p>
      {value.length > 0 && (
        <div className="mt-3 rounded-[22px] bg-[var(--glass)] p-3">
          <p className="mb-2 text-sm font-bold">Priority <span className="font-normal text-muted">· higher priority places get more of each day&apos;s searches</span></p>
          <ul className="space-y-1.5">
            {value.map((l) => {
              const total = value.reduce((a, x) => a + (x.weight ?? 1), 0) || 1;
              return (
                <li key={`${l.country}/${l.city}`} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold">{l.city || `All of ${l.country}`}
                    <span className="ml-1.5 text-xs font-normal text-faint">{Math.round(((l.weight ?? 1) / total) * 100)}%</span></span>
                  <span className="flex gap-1">
                    {PRIORITIES.map((p) => (
                      <button key={p.w} type="button" onClick={() => onChange(value.map((x) => (x === l ? { ...x, weight: p.w } : x)))}
                        className={cn("rounded-full px-2.5 py-1 text-xs font-bold", (l.weight ?? 1) === p.w ? "btn-grad" : "bg-[var(--surface)] text-muted")}>{p.l}</button>
                    ))}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

function Cov({ name, c, off, india }: { name: string; c: { searches: number; perDay: number; days: number }; off: boolean; india?: boolean }) {
  return (
    <li className={cn("flex items-center gap-3 rounded-2xl bg-[var(--glass)] px-3.5 py-2.5", off && "opacity-50")}>
      <Radio size={16} className={off ? "text-faint" : "text-lagoon"} />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{name}</span>
        <span className="block text-xs text-muted">
          {off ? "Off" : !c.searches ? (india ? "Add an Indian location to use it" : "Add roles and locations")
            : `${c.perDay} of ${c.searches} searches a day${c.days > 1 ? ` · all covered every ${c.days} days` : ""}`}
        </span>
      </span>
    </li>
  );
}

function Num({ label, hint, value, min, max, onChange }: { label: string; hint?: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <label className="block text-sm text-muted">{label}
      <input type="number" min={min} max={max} className="field mt-1.5" value={value}
        onChange={(e) => onChange(Math.max(min, Math.min(max, Number(e.target.value) || min)))} />
      {hint && <span className="mt-1 block text-xs text-faint">{hint}</span>}
    </label>
  );
}
