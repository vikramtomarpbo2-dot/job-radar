"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, LoaderCircle, X, Sparkles, RotateCcw } from "lucide-react";
import { Mascot, type Mood } from "./mascot";
import { cn } from "@/lib/format";

type Msg = { role: "user" | "assistant"; content: string; links?: { label: string; href: string }[] };

const PAGE_HINTS: { match: (p: string) => boolean; mood: Mood; hint: string; chips: string[] }[] = [
  { match: (p) => p === "/", mood: "happy", hint: "Want me to pick today's best jobs for you?", chips: ["Which jobs should I apply to today?", "How is my search going?", "Improve my resume"] },
  { match: (p) => /^\/jobs\/[^/]+\/interview/.test(p), mood: "excited", hint: "Let's practise! Ask me for tricky questions.", chips: ["Give me 3 tough questions for this role", "How do I answer 'tell me about yourself'?"] },
  { match: (p) => /^\/jobs\/./.test(p), mood: "curious", hint: "Curious about this job? Ask me anything.", chips: ["Is this job a good fit for me?", "What should I highlight when applying?", "Help me prepare for the interview"] },
  { match: (p) => p.startsWith("/jobs"), mood: "curious", hint: "Looking for something specific? I can help.", chips: ["Show my strongest matches", "Which companies hire most for my roles?"] },
  { match: (p) => p.startsWith("/tracker"), mood: "thinking", hint: "Any applications need a follow-up?", chips: ["Which applications should I follow up?", "How many interviews do I have?"] },
  { match: (p) => p.startsWith("/insights"), mood: "thinking", hint: "I can explain what these numbers mean.", chips: ["What skills should I learn next?", "Where am I getting the best results?"] },
  { match: (p) => p.startsWith("/usage"), mood: "thinking", hint: "Wondering about limits? Ask me.", chips: ["Am I close to any limit?", "How do I get more job results?"] },
  { match: (p) => p.startsWith("/settings"), mood: "happy", hint: "Need help with settings?", chips: ["How does auto-apply work?", "How do I set up WhatsApp alerts?", "What locations should I add?"] },
  { match: (p) => p.startsWith("/profile"), mood: "love", hint: "A strong profile gets better matches!", chips: ["How can I improve my CV?", "Which skills are missing from my profile?"] },
  { match: () => true, mood: "happy", hint: "Hi! I'm Sky. Need a hand?", chips: ["What should I do next?", "How does this app work?"] },
];
const KEY = "sr-chat";

/** Floating mascot on every page; opens a chat with the AI assistant. */
export function Companion() {
  const path = usePathname();
  const ctx = PAGE_HINTS.find((h) => h.match(path))!;
  const [open, setOpen] = useState(false);
  const [bubble, setBubble] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>(() => {
    if (typeof window === "undefined") return [];
    try { return JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as Msg[]; } catch { return []; }
  });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [scrolledPast, setScrolledPast] = useState(false);
  const hidden = path === "/" && !scrolledPast;
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => { try { sessionStorage.setItem(KEY, JSON.stringify(msgs.slice(-20))); } catch {} }, [msgs]);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" }); }, [msgs, busy]);

  // a short hint whenever you land on a page
  useEffect(() => {
    if (open) return;
    const show = setTimeout(() => setBubble(ctx.hint), 900);
    const hide = setTimeout(() => setBubble(null), 6500);
    return () => { clearTimeout(show); clearTimeout(hide); };
  }, [path, open, ctx.hint]);

  // on the home page the big mascot is already there: show the small one only after scrolling past it
  useEffect(() => {
    if (path !== "/") return;
    const onScroll = () => setScrolledPast(window.scrollY >= 420);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [path]);

  useEffect(() => {
    const openFromAnywhere = (e: Event) => { setOpen(true); const q = (e as CustomEvent<string>).detail; if (q) send(q); };
    window.addEventListener("sr-assistant", openFromAnywhere);
    return () => window.removeEventListener("sr-assistant", openFromAnywhere);
  });

  async function send(q: string) {
    q = q.trim();
    if (!q || busy) return;
    const next = [...msgs, { role: "user" as const, content: q }];
    setMsgs(next); setText(""); setBusy(true);
    try {
      const res = await fetch("/api/ai/assistant", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next.map(({ role, content }) => ({ role, content })), page: path }) });
      const data = await res.json().catch(() => ({}));
      setMsgs([...next, { role: "assistant", content: res.ok ? data.reply : (data.error ?? "Something went wrong. Try again?"), links: data.links }]);
    } catch {
      setMsgs([...next, { role: "assistant", content: "I couldn't reach the server. Check your connection and try again." }]);
    }
    setBusy(false);
  }

  return (
    <>
      {open && (
        <div role="dialog" aria-label="Sky, your assistant"
          className="glass-strong pop-in fixed inset-x-3 bottom-24 z-50 flex max-h-[min(75dvh,620px)] flex-col overflow-hidden rounded-[30px] sm:inset-x-auto sm:bottom-28 sm:right-6 sm:w-[400px] lg:bottom-28">
          <div className="flex items-center gap-3 border-b border-[var(--stroke)] px-4 py-3">
            <Mascot size={44} mood={busy ? "thinking" : ctx.mood} track />
            <div className="min-w-0 flex-1">
              <p className="font-display text-[17px] leading-tight">Sky</p>
              <p className="flex items-center gap-1.5 text-xs text-muted"><span className="live-dot" />{busy ? "Thinking…" : "AI job-search agent · online"}</p>
            </div>
            {msgs.length > 0 && (
              <button onClick={() => setMsgs([])} aria-label="New chat" title="New chat" className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-[var(--glass)]"><RotateCcw size={16} /></button>
            )}
            <button onClick={() => setOpen(false)} aria-label="Close assistant" className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-[var(--glass)]"><X size={18} /></button>
          </div>
          <div ref={list} className="flex-1 space-y-3 overflow-y-auto scroll-thin px-4 py-4">
            {msgs.length === 0 && (
              <div className="rounded-[22px] bg-[var(--glass)] p-4 text-sm">
                <p className="font-semibold">Hi! I&apos;m Sky, your AI agent</p>
                <p className="mt-1 text-muted">I know your matches, applications and CV. Ask me for recommendations, resume tips, interview prep, or where to find anything.</p>
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
                <div className={cn("max-w-[85%] whitespace-pre-line rounded-[20px] px-3.5 py-2.5 text-[14px] leading-relaxed",
                  m.role === "user" ? "btn-grad rounded-br-md" : "rounded-bl-md bg-[var(--glass)]")}>
                  {m.content}
                  {m.links && m.links.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {m.links.map((l) => (
                        <Link key={l.href + l.label} href={l.href} onClick={() => setOpen(false)}
                          className="rounded-full bg-[var(--surface)] px-3 py-1 text-xs font-bold text-lagoon shadow-sm hover:brightness-105">{l.label} →</Link>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {busy && <div className="flex"><div className="flex gap-1 rounded-[20px] bg-[var(--glass)] px-4 py-3">
              {[0, 1, 2].map((d) => <span key={d} className="h-2 w-2 animate-bounce rounded-full bg-[var(--lagoon)]" style={{ animationDelay: `${d * 120}ms` }} />)}
            </div></div>}
          </div>
          <div className="border-t border-[var(--stroke)] p-3">
            <div className="no-scrollbar mb-2 flex gap-1.5 overflow-x-auto">
              {ctx.chips.map((c) => (
                <button key={c} onClick={() => send(c)} disabled={busy}
                  className="shrink-0 rounded-full bg-[var(--glass)] px-3 py-1.5 text-xs font-semibold text-muted hover:text-ink disabled:opacity-50">
                  <Sparkles size={11} className="mr-1 inline text-lagoon" />{c}
                </button>
              ))}
            </div>
            <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="flex items-center gap-2">
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask Sky anything…" className="field rounded-full py-2.5" aria-label="Message Sky" />
              <button disabled={busy || !text.trim()} aria-label="Send" className="btn-grad grid h-11 w-11 shrink-0 place-items-center rounded-full disabled:opacity-50">
                {busy ? <LoaderCircle size={18} className="animate-spin" /> : <ArrowUp size={18} />}
              </button>
            </form>
          </div>
        </div>
      )}

      <div className={cn("fixed bottom-24 right-3 z-40 flex items-end gap-2 transition-[opacity,translate] duration-300 sm:right-6 lg:bottom-6",
        hidden && !open ? "pointer-events-none translate-y-6 opacity-0" : "opacity-100")}>
        {bubble && !open && (
          <button onClick={() => setOpen(true)} className="glass-strong pop-in mb-10 max-w-[220px] rounded-[18px] rounded-br-sm px-3.5 py-2 text-left text-[13px] font-semibold">
            {bubble}
          </button>
        )}
        <button onClick={() => setOpen((o) => !o)} aria-label={open ? "Close Sky" : "Open Sky, your assistant"} aria-expanded={open}
          className="rounded-full p-1 drop-shadow-[0_12px_20px_rgba(0,0,0,0.25)] transition-transform hover:-translate-y-1 hover:scale-105">
          <Mascot size={64} mood={open ? "excited" : ctx.mood} />
        </button>
      </div>
    </>
  );
}

/** Opens the assistant from any button, optionally with a question. */
export function askSky(question?: string) {
  window.dispatchEvent(new CustomEvent("sr-assistant", { detail: question }));
}
