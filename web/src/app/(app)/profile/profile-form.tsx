"use client";
import { useRef, useState } from "react";
import { Upload, FileText, LoaderCircle, Sparkles, X, CircleCheck } from "lucide-react";
import { createClient } from "@/lib/db/client";
import type { Profile } from "@/lib/types";
import { Panel, PanelTitle, btn } from "@/components/ui";
import { cn, timeAgo } from "@/lib/format";

type Fields = Pick<Profile, "full_name" | "headline" | "email" | "phone" | "location" | "linkedin" | "summary" | "skills" | "experience_years">;

export function ProfileForm({ initial, unscored, aiReady }: { initial: Profile; unscored: number; aiReady: boolean }) {
  const [p, setP] = useState<Fields>(pick(initial));
  const [cvName, setCvName] = useState(initial.cv_file_name);
  const [cvDate, setCvDate] = useState(initial.cv_path ? initial.updated_at : null);
  const [upload, setUpload] = useState<"idle" | "busy">("idle");
  const [save, setSave] = useState<"idle" | "busy" | "done">("idle");
  const [err, setErr] = useState("");
  const [skill, setSkill] = useState("");
  const [score, setScore] = useState<{ busy: boolean; left: number; msg: string }>({ busy: false, left: unscored, msg: "" });
  const fileRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);

  async function uploadCv(file: File) {
    setErr(""); setUpload("busy");
    const fd = new FormData(); fd.append("file", file);
    const res = await fetch("/api/profile/cv", { method: "POST", body: fd });
    const data = await res.json().catch(() => ({}));
    setUpload("idle");
    if (data.profile) { setP(pick(data.profile)); setCvName(data.profile.cv_file_name); setCvDate(data.profile.updated_at); }
    if (!res.ok) setErr(data.error ?? "Upload failed.");
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSave("busy"); setErr("");
    const { error } = await createClient().from("profile")
      .update({ ...p, experience_years: p.experience_years === null || Number.isNaN(Number(p.experience_years)) ? null : Number(p.experience_years), updated_at: new Date().toISOString() })
      .eq("id", 1);
    if (error) { setErr(error.message); setSave("idle"); return; }
    setSave("done"); setTimeout(() => setSave("idle"), 2000);
  }

  async function rescore(mode: "unscored" | "recent") {
    setScore((s) => ({ ...s, busy: true, msg: "" }));
    let total = 0, left = score.left, failures = 0;
    const rounds = mode === "unscored" ? 12 : 2;
    for (let round = 0; round < rounds; round++) {
      let data: { scored?: number; remaining?: number; error?: string } = {};
      let ok = false;
      try {
        const res = await fetch("/api/ai/score", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode }) });
        data = await res.json().catch(() => ({ error: res.status === 504 ? "The AI took too long on that batch." : `Server error ${res.status}.` }));
        ok = res.ok;
      } catch {
        data = { error: "Connection lost." };
      }
      if (!ok) {
        if (++failures <= 2) { setScore((s) => ({ ...s, busy: true, msg: `${data.error ?? "Scoring failed."} Retrying…` })); continue; }
        setScore((s) => ({ ...s, busy: false, left, msg: `${data.error ?? "Scoring failed."} Scored ${total} before stopping; press the button to continue.` }));
        return;
      }
      failures = 0;
      total += data.scored ?? 0;
      left = data.remaining ?? left;
      setScore({ busy: true, left, msg: `Scored ${total} so far…` });
      if (!data.scored || !left) break;
    }
    setScore({ busy: false, left, msg: `Scored ${total} jobs.${left ? ` ${left} still waiting, press again to continue.` : " All done."}` });
  }

  const set = <K extends keyof Fields>(k: K, v: Fields[K]) => setP((x) => ({ ...x, [k]: v }));
  const addSkill = () => {
    const s = skill.trim();
    if (s && !p.skills.includes(s)) set("skills", [...p.skills, s]);
    setSkill("");
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
      <div className="flex flex-col gap-6">
        <Panel strong className="p-5 md:p-6">
          <PanelTitle>Your CV</PanelTitle>
          <button type="button" onClick={() => fileRef.current?.click()} disabled={upload === "busy" || !aiReady}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) uploadCv(f); }}
            className={cn("flex w-full flex-col items-center justify-center rounded-3xl border-2 border-dashed px-4 py-10 text-center transition-colors",
              drag ? "border-[var(--lagoon)] bg-[var(--glass-strong)]" : "border-stroke hover:border-[var(--stroke-strong)]")}>
            {upload === "busy" ? <LoaderCircle className="animate-spin text-lagoon" size={30} /> : <Upload className="text-lagoon" size={30} />}
            <span className="mt-3 font-medium">{upload === "busy" ? "Reading your CV…" : "Drop your CV here or choose a file"}</span>
            <span className="mt-1 text-sm text-muted">PDF, up to 4 MB</span>
          </button>
          <input ref={fileRef} type="file" accept="application/pdf" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadCv(f); e.target.value = ""; }} />
          {cvName && (
            <p className="mt-4 flex items-center gap-2 text-sm text-muted">
              <FileText size={16} className="text-lagoon" /> <span className="truncate text-ink">{cvName}</span>
              {cvDate && <span className="shrink-0">uploaded {timeAgo(cvDate)}</span>}
            </p>
          )}
          {!aiReady && <p className="mt-3 text-sm text-amber">CV reading needs GEMINI_API_KEY in the app’s environment variables.</p>}
          <p className="mt-3 text-xs text-faint">Your CV is stored privately and attached when you send an application email.</p>
        </Panel>

        <Panel className="p-5 md:p-6">
          <PanelTitle>Match scores</PanelTitle>
          <p className="text-sm text-muted">
            {score.left ? `${score.left} jobs haven't been scored yet.` : "Every job has a score."} After updating your CV, rescore so matches reflect it.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button onClick={() => rescore("unscored")} disabled={score.busy || !aiReady || !score.left} className={cn(btn.base, btn.primary)}>
              {score.busy ? <LoaderCircle size={16} className="animate-spin" /> : <Sparkles size={16} />} Score unscored jobs
            </button>
            <button onClick={() => rescore("recent")} disabled={score.busy || !aiReady} className={cn(btn.base, btn.ghost)}>Rescore latest jobs</button>
          </div>
          {score.msg && <p className="mt-3 text-sm text-muted" role="status">{score.msg}</p>}
        </Panel>
      </div>

      <Panel className="p-5 md:p-6">
        <form onSubmit={saveProfile} className="space-y-4">
          <PanelTitle>Details the AI uses</PanelTitle>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" value={p.full_name} onChange={(v) => set("full_name", v)} />
            <Field label="Location" value={p.location} onChange={(v) => set("location", v)} />
            <Field label="Email" type="email" value={p.email} onChange={(v) => set("email", v)} />
            <Field label="Phone" value={p.phone} onChange={(v) => set("phone", v)} />
            <Field label="LinkedIn URL" value={p.linkedin} onChange={(v) => set("linkedin", v)} />
            <Field label="Years of experience" type="number" value={p.experience_years?.toString() ?? ""} onChange={(v) => set("experience_years", v === "" ? null : Number(v))} />
          </div>
          <Field label="Headline" value={p.headline} onChange={(v) => set("headline", v)} />
          <label className="block">
            <span className="text-sm text-muted">Summary</span>
            <textarea rows={5} className="field mt-1.5 resize-y" value={p.summary ?? ""} onChange={(e) => set("summary", e.target.value)} />
          </label>
          <div>
            <span className="text-sm text-muted">Skills</span>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {p.skills.map((s) => (
                <span key={s} className="glass-flat inline-flex items-center gap-1 rounded-full py-1 pl-3 pr-1.5 text-sm">
                  {s}
                  <button type="button" aria-label={`Remove ${s}`} onClick={() => set("skills", p.skills.filter((x) => x !== s))}
                    className="rounded-full p-0.5 text-faint hover:text-ink"><X size={14} /></button>
                </span>
              ))}
            </div>
            <div className="mt-2 flex gap-2">
              <input className="field" value={skill} onChange={(e) => setSkill(e.target.value)} placeholder="Add a skill and press Enter"
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addSkill(); } }} />
              <button type="button" onClick={addSkill} className={cn(btn.base, btn.ghost)}>Add</button>
            </div>
          </div>
          {err && <p className="text-sm text-rose" role="alert">{err}</p>}
          <div className="flex items-center gap-3 pt-2">
            <button type="submit" disabled={save === "busy"} className={cn(btn.base, btn.primary)}>
              {save === "busy" && <LoaderCircle size={16} className="animate-spin" />} Save profile
            </button>
            {save === "done" && <span className="flex items-center gap-1.5 text-sm text-lagoon"><CircleCheck size={16} /> Saved</span>}
          </div>
        </form>
      </Panel>
    </div>
  );
}

function Field({ label, value, onChange, type = "text" }: { label: string; value: string | null; onChange: (v: string) => void; type?: string }) {
  return (
    <label className="block">
      <span className="text-sm text-muted">{label}</span>
      <input type={type} className="field mt-1.5" value={value ?? ""} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function pick(p: Profile): Fields {
  return {
    full_name: p.full_name, headline: p.headline, email: p.email, phone: p.phone, location: p.location,
    linkedin: p.linkedin, summary: p.summary, skills: p.skills ?? [], experience_years: p.experience_years,
  };
}
