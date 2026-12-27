"use client";
import { useState } from "react";
import { Check, Copy, Download, KeyRound, LoaderCircle, Plus, Save, Smartphone, Sparkles, Trash2, Laptop, Unplug, Zap } from "lucide-react";
import type { Profile } from "@/lib/types";
import { Chip, Panel, PanelTitle, btn } from "@/components/ui";
import { createClient } from "@/lib/db/client";
import { cn } from "@/lib/format";

type Answer = { q: string; a: string };
type Details = Record<string, string | number | boolean | Answer[] | undefined> & { answers?: Answer[] };

const FIELDS: { k: string; l: string; type?: string; ph?: string; opts?: string[] }[] = [
  { k: "first_name", l: "First name" }, { k: "last_name", l: "Last name" },
  { k: "dob", l: "Date of birth", type: "date" }, { k: "gender", l: "Gender", opts: ["", "Male", "Female", "Other"] },
  { k: "address", l: "Address", ph: "House, street, area" }, { k: "city", l: "City", ph: "New Delhi" },
  { k: "state", l: "State", ph: "Delhi" }, { k: "pincode", l: "PIN code", ph: "110001" },
  { k: "current_company", l: "Current / last company" }, { k: "current_title", l: "Current / last designation" },
  { k: "total_exp_years", l: "Total experience (years)", type: "number", ph: "2" },
  { k: "notice_days", l: "Notice period", opts: ["", "0", "15", "30", "45", "60", "90"] },
  { k: "current_ctc_lpa", l: "Current CTC (lakhs a year)", type: "number", ph: "3.6" },
  { k: "expected_ctc_lpa", l: "Expected CTC (lakhs a year)", type: "number", ph: "5" },
  { k: "degree", l: "Highest degree", ph: "B.Tech" }, { k: "branch", l: "Branch / specialisation", ph: "Mechanical Engineering" },
  { k: "college", l: "College / university" }, { k: "grad_year", l: "Year of passing", ph: "2024" },
  { k: "cgpa", l: "CGPA / %", ph: "7.69" }, { k: "class12_pct", l: "Class 12 %", ph: "82" }, { k: "class10_pct", l: "Class 10 %", ph: "67" },
  { k: "languages", l: "Languages", ph: "English, Hindi" }, { k: "github", l: "GitHub" }, { k: "portfolio", l: "Portfolio / website" },
  { k: "heard_from", l: "How did you hear about us?", ph: "Job portal" },
];
const APP = typeof window !== "undefined" ? window.location.origin : "";

function bookmarklet(engine: string, raw: unknown, token: string) {
  const eng = engine.split("\n").filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l)).map((l) => l.trim()).join("\n");
  const run = `var D=${JSON.stringify(raw)},K=${JSON.stringify(token)},A=${JSON.stringify(APP)};
function api(p,b){return fetch(A+p,{method:"POST",headers:{Authorization:"Bearer "+K,"Content-Type":"application/json"},body:JSON.stringify(b)}).then(function(r){return r.json()})}
function go(cv){SeekersAutofill.fill(D,{cvFile:cv,answer:function(q,m){return api("/api/autofill/answer",{question:q,max:m,page:{title:document.title,url:location.href,text:(document.body.innerText||"").slice(0,3000)}}).then(function(r){return r.answer||""}).catch(function(){return ""})},markApplied:function(){return api("/api/autofill/applied",{url:location.href,title:document.title,company:""})}})}
if(D.cv_url){fetch(D.cv_url,{headers:{Authorization:"Bearer "+K}}).then(function(r){if(!r.ok)throw 0;return r.blob()}).then(function(b){go(new File([b],D.cv_name||"CV.pdf",{type:"application/pdf"}))}).catch(function(){go(null)})}else{go(null)}`;
  return "javascript:" + encodeURIComponent(`(function(){${eng}\n${run}})();`);
}

/** Profile → Job-form autofill: your details once, then one tap on any application form (phone bookmark or laptop extension). */
export function Autofill({ profile }: { profile: Profile }) {
  const [d, setD] = useState<Details>(() => {
    const parts = (profile.full_name ?? "").trim().split(/\s+/);
    return { first_name: parts[0] ?? "", last_name: parts.length > 1 ? parts[parts.length - 1] : "", city: (profile.location ?? "").split(",")[0],
      total_exp_years: profile.experience_years ?? "", relocate: true, heard_from: "Job portal", languages: "English, Hindi", ...((profile.autofill ?? {}) as Details) };
  });
  const [busy, setBusy] = useState<"" | "save" | "cv" | "phone" | "laptop" | "off">("");
  const [msg, setMsg] = useState("");
  const [code, setCode] = useState<{ kind: "phone" | "laptop"; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const set = (k: string, v: string | boolean) => setD((x) => ({ ...x, [k]: v }));
  const answers = (d.answers ?? []) as Answer[];

  async function save() {
    setBusy("save"); setMsg("");
    const clean: Details = { ...d };
    for (const k of ["total_exp_years", "current_ctc_lpa", "expected_ctc_lpa", "notice_days"]) {
      clean[k] = clean[k] === "" || clean[k] === undefined ? "" : Number(clean[k]);
    }
    clean.answers = answers.filter((a) => a.q.trim() && a.a.trim());
    const { error } = await createClient().from("profile").update({ autofill: clean, updated_at: new Date().toISOString() }).eq("id", 1);
    setBusy(""); setMsg(error ? error.message : "Saved. If you made a phone bookmark before, make it again so it has these details.");
  }

  async function fromCv() {
    setBusy("cv"); setMsg("");
    const r = await (await fetch("/api/autofill/from-cv", { method: "POST" })).json();
    setBusy("");
    if (r.error) { setMsg(r.error); return; }
    const got = r.autofill as Record<string, string>;
    let n = 0;
    setD((x) => {
      const y = { ...x };
      for (const [k, v] of Object.entries(got)) if (v !== "" && v !== null && (y[k] === undefined || y[k] === "")) { y[k] = v; n++; }
      return y;
    });
    setTimeout(() => setMsg(n ? `Filled ${n} empty field${n === 1 ? "" : "s"} from your CV. Check them, then Save.` : "Nothing new found in your CV."), 0);
  }

  async function makeCode(kind: "phone" | "laptop") {
    setBusy(kind); setMsg(""); setCode(null);
    try {
      const t = await (await fetch("/api/autofill/token", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: kind === "phone" ? "phone" : "browser" }) })).json();
      if (!t.token) throw new Error(t.error || "Couldn't make a code");
      if (kind === "laptop") { setCode({ kind, text: t.token }); return; }
      const data = await (await fetch("/api/autofill/data", { headers: { Authorization: `Bearer ${t.token}` } })).json();
      const engine = await (await fetch("/autofill/engine.js", { cache: "no-store" })).text();
      setCode({ kind, text: bookmarklet(engine, data, t.token) });
    } catch (e) {
      setMsg((e as Error).message);
    } finally { setBusy(""); }
  }

  async function disconnectAll() {
    if (!window.confirm("Disconnect every phone bookmark and extension? You’ll need a new code for each one you still use.")) return;
    setBusy("off"); setMsg(""); setCode(null);
    const r = await fetch("/api/autofill/token", { method: "DELETE" }).then((x) => x.json()).catch(() => ({ error: "Couldn't reach the server. Try again." }));
    setBusy("");
    setMsg(r.error || (r.removed ? `Disconnected ${r.removed} code${r.removed === 1 ? "" : "s"}. Old bookmarks and extensions no longer work.` : "Nothing was connected."));
  }

  async function copy() {
    if (!code) return;
    try { await navigator.clipboard.writeText(code.text); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { setMsg("Couldn't copy: select the text and copy it by hand."); }
  }

  const input = "w-full rounded-2xl bg-[var(--glass)] px-3.5 py-2.5 text-sm outline-none ring-[var(--lagoon)] focus:ring-2";

  return (
    <Panel className="scroll-mt-24 p-5 md:p-6">
      <div id="autofill" className="relative -top-24" />
      <PanelTitle aside={<Zap size={18} className="text-lagoon" />}>Job-form autofill</PanelTitle>
      <p className="-mt-2 mb-4 max-w-3xl text-sm text-muted">
        Fill these once. Then on any application form (Workday, Naukri, Greenhouse, Lever, company sites) one tap fills your details,
        uploads your CV and drafts answers to open questions with AI. You check and press Submit, about 30 seconds a job.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <button onClick={fromCv} disabled={busy !== ""} className={cn(btn.base, btn.soft, "py-2")}>
          {busy === "cv" ? <LoaderCircle size={15} className="animate-spin" /> : <Sparkles size={15} />} Fill from my CV
        </button>
        {!profile.cv_path && <Chip tone="amber">Upload your CV above so it can be attached</Chip>}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {FIELDS.map((f) => (
          <label key={f.k} className="block">
            <span className="text-xs text-muted">{f.l}</span>
            {f.opts ? (
              <select value={String(d[f.k] ?? "")} onChange={(e) => set(f.k, e.target.value)} className={cn(input, "mt-1")}>
                {f.opts.map((o) => <option key={o} value={o}>{f.k === "notice_days" ? (o === "" ? "—" : o === "0" ? "Immediate" : `${o} days`) : o || "—"}</option>)}
              </select>
            ) : (
              <input type={f.type ?? "text"} value={String(d[f.k] ?? "")} placeholder={f.ph} onChange={(e) => set(f.k, e.target.value)} className={cn(input, "mt-1")} />
            )}
          </label>
        ))}
        <label className="flex items-center gap-2 self-end rounded-2xl bg-[var(--glass)] px-3.5 py-2.5 text-sm">
          <input type="checkbox" checked={d.relocate !== false} onChange={(e) => set("relocate", e.target.checked)} /> Willing to relocate
        </label>
      </div>

      <div className="mt-5">
        <p className="text-sm font-semibold">Saved answers</p>
        <p className="text-xs text-faint">For questions you see again and again. Matching questions are filled with these first; anything else gets an AI draft.</p>
        <div className="mt-2 space-y-2">
          {answers.map((a, i) => (
            <div key={i} className="grid gap-2 rounded-2xl bg-[var(--glass)] p-3 sm:grid-cols-[1fr_2fr_auto]">
              <input value={a.q} placeholder="Question, e.g. Why do you want to join us?" onChange={(e) => setD((x) => ({ ...x, answers: answers.map((y, j) => j === i ? { ...y, q: e.target.value } : y) }))} className={input} />
              <textarea value={a.a} rows={2} placeholder="Your answer" onChange={(e) => setD((x) => ({ ...x, answers: answers.map((y, j) => j === i ? { ...y, a: e.target.value } : y) }))} className={input} />
              <button onClick={() => setD((x) => ({ ...x, answers: answers.filter((_, j) => j !== i) }))} className={cn(btn.base, btn.quiet, "px-2")} aria-label="Remove"><Trash2 size={15} /></button>
            </div>
          ))}
          <button onClick={() => setD((x) => ({ ...x, answers: [...answers, { q: "", a: "" }] }))} className={cn(btn.base, btn.soft, "py-2")}><Plus size={15} /> Add a saved answer</button>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <button onClick={save} disabled={busy !== ""} className={cn(btn.base, btn.primary)}>
          {busy === "save" ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />} Save details
        </button>
        {msg && <span className="text-sm text-muted">{msg}</span>}
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <div className="rounded-3xl bg-[var(--glass)] p-4">
          <p className="flex items-center gap-2 font-semibold"><Smartphone size={17} className="text-lagoon" /> On your phone (Chrome)</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted">
            <li>Save your details above, then tap <b>Make phone bookmark</b> and <b>Copy</b>.</li>
            <li>Chrome → ⋮ → ☆ (bookmark this page) → <b>Edit</b>. Name it <b>Autofill</b>, paste the code into the address (URL) box, save.</li>
            <li>On any application form: tap the address bar, type <b>Autofill</b>, tap the ⭐ bookmark. Check the fields, then Submit.</li>
          </ol>
          <button onClick={() => makeCode("phone")} disabled={busy !== ""} className={cn(btn.base, btn.primary, "mt-3 py-2")}>
            {busy === "phone" ? <LoaderCircle size={15} className="animate-spin" /> : <Smartphone size={15} />} Make phone bookmark
          </button>
          <p className="mt-2 text-xs text-faint">Some strict sites block bookmarks from loading your CV or AI answers; the details still fill.</p>
        </div>

        <div className="rounded-3xl bg-[var(--glass)] p-4">
          <p className="flex items-center gap-2 font-semibold"><Laptop size={17} className="text-lagoon" /> On your laptop (Chrome, Edge, Brave)</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted">
            <li><a className="underline" href="/seekers-autofill.zip" download>Download the extension</a> and unzip it.</li>
            <li>Open <b>chrome://extensions</b> (Edge: edge://extensions) → turn on <b>Developer mode</b> → <b>Load unpacked</b> → pick the unzipped folder.</li>
            <li>Tap <b>Make connection code</b> below, click the extension’s icon, paste the code, Connect.</li>
            <li>A <b>⚡ Autofill</b> button appears on every application form. One click fills it, uploads your CV and writes open answers.</li>
          </ol>
          <div className="mt-3 flex flex-wrap gap-2">
            <a href="/seekers-autofill.zip" download className={cn(btn.base, btn.soft, "py-2")}><Download size={15} /> Extension (.zip)</a>
            <button onClick={() => makeCode("laptop")} disabled={busy !== ""} className={cn(btn.base, btn.primary, "py-2")}>
              {busy === "laptop" ? <LoaderCircle size={15} className="animate-spin" /> : <KeyRound size={15} />} Make connection code
            </button>
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button onClick={disconnectAll} disabled={busy !== ""} className={cn(btn.base, btn.soft, "py-2")}>
          {busy === "off" ? <LoaderCircle size={15} className="animate-spin" /> : <Unplug size={15} />} Disconnect all devices
        </button>
        <span className="text-xs text-faint">Lost a phone or laptop? This stops every code at once. Each code also stops by itself after 90 days.</span>
      </div>

      {code && (
        <div className="mt-4 rounded-3xl bg-[var(--glass)] p-4">
          <p className="text-sm font-semibold">{code.kind === "phone" ? "Your phone bookmark (copy it into the bookmark’s address)" : "Your connection code (paste it into the extension)"}</p>
          <textarea readOnly value={code.text} rows={code.kind === "phone" ? 3 : 1} onFocus={(e) => e.currentTarget.select()}
            className="mt-2 w-full rounded-2xl bg-[var(--frost)] p-3 font-mono text-xs" />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button onClick={copy} className={cn(btn.base, btn.primary, "py-2")}>{copied ? <Check size={15} /> : <Copy size={15} />} {copied ? "Copied" : "Copy"}</button>
            <span className="text-xs text-faint">Treat it like a password. Anyone who has it can read your autofill details and CV. It works for 90 days.</span>
          </div>
        </div>
      )}
    </Panel>
  );
}
