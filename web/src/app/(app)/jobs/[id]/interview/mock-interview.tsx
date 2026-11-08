"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Mic, MicOff, Sparkles, LoaderCircle, Volume2, ArrowRight, RotateCcw, CircleCheck, CircleAlert } from "lucide-react";
import { Panel, ScoreOrb, btn } from "@/components/ui";
import { cn } from "@/lib/format";
import type { Feedback } from "@/app/api/ai/interview/route";

type Rec = {
  lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null; onerror: (() => void) | null;
};
type RecCtor = new () => Rec;
const getRec = (): RecCtor | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};
const noop = () => () => {};

export function MockInterview({ jobId, kitQuestions, aiReady }: { jobId: string; kitQuestions: string[]; aiReady: boolean }) {
  const [questions, setQuestions] = useState<string[]>([]);
  const [i, setI] = useState(0);
  const [answer, setAnswer] = useState("");
  const [results, setResults] = useState<(Feedback | null)[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [listening, setListening] = useState(false);
  const rec = useRef<Rec | null>(null);
  const base = useRef("");
  const canListen = useSyncExternalStore(noop, () => Boolean(getRec()), () => false);
  const done = questions.length > 0 && i >= questions.length;
  const current = results[i] ?? null;

  useEffect(() => () => rec.current?.stop(), []);

  async function call(payload: object) {
    setBusy(true); setErr("");
    const res = await fetch("/api/ai/interview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobId, ...payload }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(data.error ?? "The AI couldn't answer. Try again."); return null; }
    return data;
  }
  async function start(fresh: boolean) {
    if (!fresh && kitQuestions.length) { begin(kitQuestions.slice(0, 6)); return; }
    const data = await call({ action: "start" });
    if (data) begin(data.questions);
  }
  function begin(qs: string[]) { setQuestions(qs); setResults([]); setI(0); setAnswer(""); speak(qs[0]); }
  async function grade() {
    stopListening();
    const data = await call({ action: "grade", question: questions[i], answer });
    if (data) setResults((r) => { const n = [...r]; n[i] = data.feedback; return n; });
  }
  function next() { const n = i + 1; setI(n); setAnswer(""); if (n < questions.length) speak(questions[n]); }
  function speak(text?: string) {
    if (!text || typeof speechSynthesis === "undefined") return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text); u.rate = 1; u.lang = "en-GB";
    speechSynthesis.speak(u);
  }
  function startListening() {
    const Ctor = getRec(); if (!Ctor) return;
    const r = new Ctor(); r.lang = "en-IN"; r.continuous = true; r.interimResults = true;
    base.current = answer ? answer.trimEnd() + " " : "";
    r.onresult = (e) => {
      let finals = "", interim = "";
      for (let k = 0; k < e.results.length; k++) { const t = e.results[k][0].transcript; if (e.results[k].isFinal) finals += t; else interim += t; }
      setAnswer(base.current + finals + interim);
    };
    r.onend = () => setListening(false); r.onerror = () => setListening(false);
    rec.current = r; r.start(); setListening(true);
  }
  function stopListening() { rec.current?.stop(); rec.current = null; setListening(false); }

  if (!questions.length) {
    return (
      <Panel strong className="p-6 md:p-8">
        <Sparkles className="text-amber" size={26} />
        <h2 className="mt-3 font-display text-[32px] leading-tight">Ready when you are</h2>
        <p className="mt-2 max-w-xl text-muted">Six questions, the way a real interview runs: background, role skills, behaviour (use STAR), and one on a gap in your CV.</p>
        {err && <p className="mt-3 text-sm text-rose" role="alert">{err}</p>}
        <div className="mt-5 flex flex-wrap gap-2">
          {kitQuestions.length > 0 && <button onClick={() => start(false)} disabled={busy} className={cn(btn.base, btn.primary)}>Use my apply-kit questions</button>}
          <button onClick={() => start(true)} disabled={busy || !aiReady} className={cn(btn.base, kitQuestions.length ? btn.ghost : btn.primary)}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Sparkles size={16} />} {busy ? "Preparing…" : "Generate fresh questions"}
          </button>
        </div>
      </Panel>
    );
  }

  if (done) {
    const graded = results.filter(Boolean) as Feedback[];
    const avg = graded.length ? Math.round((graded.reduce((s, f) => s + f.score, 0) / graded.length) * 10) : null;
    return (
      <Panel strong className="p-6 md:p-8">
        <div className="flex flex-col gap-6 md:flex-row md:items-center">
          <ScoreOrb score={avg} size={120} label />
          <div>
            <h2 className="font-display text-[34px] leading-tight">{avg == null ? "Session done" : avg >= 75 ? "Interview-ready" : avg >= 55 ? "Getting there" : "Keep practising"}</h2>
            <p className="mt-1 text-muted">Average {avg == null ? "–" : `${(avg / 10).toFixed(1)}/10`} across {graded.length} graded answer{graded.length === 1 ? "" : "s"}.</p>
          </div>
        </div>
        <ol className="mt-6 space-y-2">
          {questions.map((q, k) => (
            <li key={k} className="glass-flat flex items-start gap-3 rounded-2xl p-3">
              <span className="tabular w-10 shrink-0 font-semibold text-lagoon">{results[k] ? `${results[k]!.score}/10` : "–"}</span>
              <span className="flex-1">{q}<span className="mt-0.5 block text-sm text-muted">{results[k]?.improve[0]}</span></span>
            </li>
          ))}
        </ol>
        <button onClick={() => { setQuestions([]); setResults([]); }} className={cn(btn.base, btn.primary, "mt-6")}><RotateCcw size={16} /> Practise again</button>
      </Panel>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <Panel strong className="p-5 md:p-7">
        <div className="flex items-center justify-between gap-3 text-sm text-muted">
          <span className="tabular">Question {i + 1} of {questions.length}</span>
          <div className="h-1 w-32 overflow-hidden rounded-full bg-[var(--track)]">
            <span className="progress-line block h-full rounded-full transition-all duration-500" style={{ width: `${((i + (current ? 1 : 0)) / questions.length) * 100}%` }} />
          </div>
        </div>
        <div className="mt-4 flex items-start gap-3">
          <h2 className="flex-1 font-display text-[28px] leading-tight md:text-[34px]">{questions[i]}</h2>
          <button onClick={() => speak(questions[i])} aria-label="Read the question aloud" title="Read aloud"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted hover:bg-[var(--glass-strong)] hover:text-ink"><Volume2 size={18} /></button>
        </div>
        <textarea className="field mt-5 min-h-52 resize-y leading-relaxed" value={answer} onChange={(e) => setAnswer(e.target.value)}
          placeholder={canListen ? "Tap the mic and answer out loud, or type here…" : "Type your answer…"} aria-label="Your answer" disabled={!!current} />
        {err && <p className="mt-2 text-sm text-rose" role="alert">{err}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {!current ? (
            <>
              {canListen && (
                <button onClick={listening ? stopListening : startListening} className={cn(btn.base, listening ? "bg-rose text-white" : btn.ghost)}>
                  {listening ? <MicOff size={16} /> : <Mic size={16} />} {listening ? "Stop" : "Answer out loud"}
                </button>
              )}
              <button onClick={grade} disabled={busy || !answer.trim()} className={cn(btn.base, btn.primary)}>
                {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Sparkles size={16} />} {busy ? "Grading…" : "Get feedback"}
              </button>
              <button onClick={next} className={cn(btn.base, btn.quiet)}>Skip</button>
            </>
          ) : (
            <button onClick={next} className={cn(btn.base, btn.primary)}>{i + 1 < questions.length ? "Next question" : "See results"} <ArrowRight size={16} /></button>
          )}
          {listening && <span className="flex items-center gap-2 text-sm text-rose"><span className="live-dot" /> Listening</span>}
        </div>
      </Panel>

      <Panel className="p-5 md:p-6">
        {!current ? (
          <div className="text-muted">
            <p className="font-display text-[26px] leading-tight text-ink">Tips</p>
            <ul className="mt-3 space-y-2 text-[15px] leading-relaxed">
              <li>Lead with the answer, then one concrete example.</li>
              <li>For behaviour questions use STAR: situation, task, action, result.</li>
              <li>Name a number where you have one: downtime cut, savings, yield.</li>
              <li>Keep it to about a minute.</li>
            </ul>
          </div>
        ) : (
          <div>
            <div className="flex items-center gap-4">
              <ScoreOrb score={current.score * 10} size={72} />
              <p className="flex-1 leading-relaxed">{current.verdict}</p>
            </div>
            {current.strengths.length > 0 && (
              <ul className="mt-4 space-y-1.5">
                {current.strengths.map((s) => <li key={s} className="flex gap-2 text-[15px]"><CircleCheck size={17} className="mt-0.5 shrink-0 text-lagoon" />{s}</li>)}
              </ul>
            )}
            {current.improve.length > 0 && (
              <ul className="mt-3 space-y-1.5">
                {current.improve.map((s) => <li key={s} className="flex gap-2 text-[15px]"><CircleAlert size={17} className="mt-0.5 shrink-0 text-amber" />{s}</li>)}
              </ul>
            )}
            {current.better_answer && (
              <div className="glass-flat mt-4 rounded-2xl p-4">
                <p className="mb-1.5 text-sm text-muted">A stronger answer</p>
                <p className="whitespace-pre-line text-[15px] leading-relaxed">{current.better_answer}</p>
              </div>
            )}
          </div>
        )}
      </Panel>
    </div>
  );
}
