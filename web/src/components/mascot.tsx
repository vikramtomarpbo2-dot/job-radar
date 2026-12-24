"use client";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/format";

export type Mood = "happy" | "excited" | "curious" | "thinking" | "sleepy" | "love";

/** Sky, the app's AI agent: an original illustrated portrait of a person in a headset, set in a glowing
 *  "portal" whose colours follow the active theme. Her eyes and head follow the pointer (mouse or touch),
 *  she blinks, glances around when idle, reacts to taps and changes expression with `mood`.
 *  `shy` closes her eyes (used while you type a password); `peek` opens one eye (password shown).
 *  Pure SVG + CSS, no image files, so it is crisp at every size and costs nothing to load.
 *  The export name stays `Mascot` so every screen that used the old blob picks her up. */
export function Mascot({ size = 220, mood = "happy", welcome = false, className, onClick, track = true, shy = false, peek = false,
  label = "Sky, your AI job-search agent" }: {
  size?: number; mood?: Mood; welcome?: boolean; className?: string; onClick?: () => void; track?: boolean; shy?: boolean; peek?: boolean; label?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const ref = useRef<SVGSVGElement>(null);
  const target = useRef({ x: 0, y: 0 });
  const cur = useRef({ x: 0, y: 0 });
  const lastMove = useRef(0);
  const [blink, setBlink] = useState(false);
  const [bounce, setBounce] = useState(0);
  const [tapMood, setTapMood] = useState<Mood | null>(null);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const onMove = (e: PointerEvent | TouchEvent) => {
      const el = ref.current;
      if (!el || !track) return;
      const p = "touches" in e ? e.touches[0] : e;
      if (!p) return;
      const r = el.getBoundingClientRect();
      const dx = p.clientX - (r.left + r.width / 2), dy = p.clientY - (r.top + r.height * 0.42);
      const d = Math.max(1, Math.hypot(dx, dy));
      const k = Math.min(1, d / 340);
      target.current = { x: (dx / d) * k, y: (dy / d) * k };
      lastMove.current = performance.now();
    };
    addEventListener("pointermove", onMove, { passive: true });
    addEventListener("touchstart", onMove, { passive: true });
    addEventListener("touchmove", onMove, { passive: true });
    let raf = 0;
    let wander = { x: 0, y: 0, at: 0 };
    const tick = (t: number) => {
      if (t - lastMove.current > 3500) {
        if (t > wander.at) wander = { x: Math.random() * 1.4 - 0.7, y: Math.random() * 0.7 - 0.25, at: t + 1600 + Math.random() * 2400 };
        target.current = { x: wander.x, y: wander.y };
      }
      const ease = reduce ? 1 : 0.1;
      cur.current.x += (target.current.x - cur.current.x) * ease;
      cur.current.y += (target.current.y - cur.current.y) * ease;
      const el = ref.current;
      if (el) {
        const { x, y } = cur.current;
        el.style.setProperty("--ex", `${(x * 3.2).toFixed(2)}px`);
        el.style.setProperty("--ey", `${(y * 2.2).toFixed(2)}px`);
        el.style.setProperty("--hx", `${(x * 4).toFixed(2)}px`);
        el.style.setProperty("--hy", `${(y * 2.5).toFixed(2)}px`);
        el.style.setProperty("--tilt", `${(x * 5).toFixed(2)}deg`);
        el.style.setProperty("--hair", `${(x * -2.5).toFixed(2)}px`);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    let bt: ReturnType<typeof setTimeout>;
    const scheduleBlink = () => {
      bt = setTimeout(() => { setBlink(true); setTimeout(() => setBlink(false), 130); scheduleBlink(); }, 2000 + Math.random() * 3400);
    };
    if (!reduce) scheduleBlink();
    return () => {
      cancelAnimationFrame(raf); clearTimeout(bt);
      removeEventListener("pointermove", onMove); removeEventListener("touchstart", onMove); removeEventListener("touchmove", onMove);
    };
  }, [track]);

  function tap() {
    setBounce((n) => n + 1);
    setTapMood(["excited", "love", "happy"][Math.floor(Math.random() * 3)] as Mood);
    setTimeout(() => setTapMood(null), 1400);
    try { navigator.vibrate?.(10); } catch {}
    onClick?.();
  }

  const m = tapMood ?? mood;
  const closed = shy && !peek;
  const small = size < 80;
  const g = (n: string) => `${n}-${uid}`;

  return (
    <svg ref={ref} viewBox="0 0 200 214" width={size} height={size * 1.07} role="img" aria-label={label} onClick={tap}
      className={cn("mascot-anim agent cursor-pointer select-none overflow-visible", welcome && "[animation:hop-in_900ms_cubic-bezier(.34,1.4,.64,1)_both]", className)}
      style={{ WebkitTapHighlightColor: "transparent" }}>
      <defs>
        <linearGradient id={g("portal")} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--av-a, #8fb8ff)" />
          <stop offset="1" stopColor="var(--av-b, #f6a6d0)" />
        </linearGradient>
        <linearGradient id={g("ring")} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--av-ring-a, #ffffff)" />
          <stop offset="0.5" stopColor="var(--av-ring-b, #c8b6ff)" stopOpacity="0.4" />
          <stop offset="1" stopColor="var(--av-ring-a, #ffffff)" />
        </linearGradient>
        <radialGradient id={g("skin")} cx="0.42" cy="0.38" r="0.75">
          <stop offset="0" stopColor="#f6d0b1" />
          <stop offset="0.65" stopColor="#e7b08c" />
          <stop offset="1" stopColor="#c98c69" />
        </radialGradient>
        <linearGradient id={g("neck")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c48563" />
          <stop offset="1" stopColor="#e0a682" />
        </linearGradient>
        <linearGradient id={g("hair")} x1="0" y1="0" x2="0.3" y2="1">
          <stop offset="0" stopColor="#3a2621" />
          <stop offset="0.6" stopColor="#241614" />
          <stop offset="1" stopColor="#1a0f0e" />
        </linearGradient>
        <linearGradient id={g("shine")} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="0.5" stopColor="#ffffff" stopOpacity="0.28" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={g("blazer")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--av-suit, #2b3a67)" />
          <stop offset="1" stopColor="var(--av-suit-2, #1b2546)" />
        </linearGradient>
        <radialGradient id={g("glow")} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="var(--av-glow, #ffffff)" stopOpacity="0.55" />
          <stop offset="1" stopColor="var(--av-glow, #ffffff)" stopOpacity="0" />
        </radialGradient>
        {/* the bust is clipped by the portal below its centre line, so the head "pops out" of the circle */}
        <clipPath id={g("clip")}>
          <circle cx="100" cy="122" r="84" />
          <rect x="0" y="-20" width="200" height="142" />
        </clipPath>
        <clipPath id={g("eyeL")}><path d="M75 101 Q84 93 93 101 Q84 107 75 101 Z" /></clipPath>
        <clipPath id={g("eyeR")}><path d="M107 101 Q116 93 125 101 Q116 107 107 101 Z" /></clipPath>
      </defs>

      {/* aura + portal */}
      <circle cx="100" cy="122" r="98" fill={`url(#${g("glow")})`} className="agent-aura" />
      <circle cx="100" cy="122" r="84" fill={`url(#${g("portal")})`} />
      <circle cx="100" cy="122" r="84" fill="none" stroke="#fff" strokeOpacity="0.18" strokeWidth="14" />
      {!small && (
        <g className="agent-orbit" style={{ transformOrigin: "100px 122px", transformBox: "view-box" }}>
          <circle cx="100" cy="122" r="93" fill="none" stroke={`url(#${g("ring")})`} strokeWidth="1.6" strokeDasharray="2 9" strokeLinecap="round" />
          <circle cx="193" cy="122" r="3.4" fill="var(--av-ring-b, #c8b6ff)" />
          <circle cx="7" cy="122" r="2.2" fill="#fff" opacity="0.8" />
        </g>
      )}

      <g clipPath={`url(#${g("clip")})`}>
        <g key={bounce} className={bounce ? "[animation:squish_520ms_cubic-bezier(.34,1.4,.64,1)]" : undefined} style={{ transformOrigin: "100px 200px", transformBox: "view-box" }}>
          <g className="agent-breathe" style={{ transformOrigin: "100px 214px", transformBox: "view-box" }}>
            {/* hair behind */}
            <path d="M52 104 C46 54 74 34 101 34 C129 34 156 54 149 104 C152 134 150 156 142 168 L58 168 C50 156 48 134 52 104 Z" fill={`url(#${g("hair")})`}
              style={{ translate: "var(--hair, 0px) 0", transition: "translate 200ms" }} />
            {/* body */}
            <path d="M86 146 L114 146 L116 180 Q100 190 84 180 Z" fill={`url(#${g("neck")})`} />
            <path d="M18 230 C20 196 46 178 84 173 L116 173 C154 178 180 196 182 230 Z" fill={`url(#${g("blazer")})`} />
            <path d="M84 173 L100 206 L116 173 Q100 182 84 173 Z" fill="#f7f4ef" />
            <path d="M84 173 L74 178 L94 214 L100 206 Z" fill="#000" opacity="0.18" />
            <path d="M116 173 L126 178 L106 214 L100 206 Z" fill="#000" opacity="0.18" />
            <circle cx="132" cy="196" r="3.2" fill="var(--av-ring-b, #c8b6ff)" className="agent-pin" />
            <path d="M40 200 C60 186 78 182 86 182" stroke="#fff" strokeOpacity="0.12" strokeWidth="2" fill="none" />

            {/* head follows the pointer */}
            <g style={{ translate: "var(--hx, 0px) var(--hy, 0px)", rotate: "var(--tilt, 0deg)", transformOrigin: "100px 150px", transformBox: "view-box" }}>
              {/* ears + earring */}
              <ellipse cx="66" cy="104" rx="6.5" ry="10" fill="#dda07c" />
              <ellipse cx="134" cy="104" rx="6.5" ry="10" fill="#dda07c" />
              <circle cx="134.5" cy="116" r="2.4" fill="#ffd27a" />
              {/* face */}
              <path d="M67 96 C67 66 82 52 100 52 C118 52 133 66 133 96 C133 124 119 146 100 148 C81 146 67 124 67 96 Z" fill={`url(#${g("skin")})`} />
              <path d="M70 116 C76 134 88 145 100 146 C112 145 124 134 130 116 C124 128 112 138 100 139 C88 138 76 128 70 116 Z" fill="#b97a59" opacity="0.18" />
              {/* blush */}
              <ellipse cx="79" cy="118" rx="8" ry="4.5" fill="#ff8f9e" opacity={m === "love" || m === "excited" ? 0.5 : 0.26} />
              <ellipse cx="121" cy="118" rx="8" ry="4.5" fill="#ff8f9e" opacity={m === "love" || m === "excited" ? 0.5 : 0.26} />
              {/* nose */}
              <path d="M99.5 103 Q96.5 114 98.5 118 Q101 120 104 117.5" stroke="#b5765a" strokeWidth="1.6" strokeLinecap="round" fill="none" opacity="0.75" />
              <Brows mood={m} />
              <Eyes mood={m} blink={blink} closed={closed} peek={shy && peek} g={g} />
              <Mouth mood={closed ? "happy" : m} />
              {/* fringe */}
              <path d="M63 100 C58 62 80 42 105 44 C128 46 143 63 138 99 C134 82 124 70 110 66 C102 77 84 86 63 100 Z" fill={`url(#${g("hair")})`} />
              <path d="M84 52 C96 46 116 47 128 58" stroke={`url(#${g("shine")})`} strokeWidth="5" strokeLinecap="round" fill="none" />
              {/* headset */}
              <path d="M60 100 C56 52 82 36 101 36 C120 36 146 52 141 100" stroke="#202534" strokeWidth="4.2" strokeLinecap="round" fill="none" />
              <rect x="54" y="94" width="12" height="20" rx="6" fill="#202534" />
              <rect x="56.5" y="97" width="3" height="14" rx="1.5" fill="var(--av-ring-b, #c8b6ff)" opacity="0.9" />
              <path d="M62 112 C64 128 74 134 86 133" stroke="#202534" strokeWidth="2.6" strokeLinecap="round" fill="none" />
              <circle cx="87.5" cy="133" r="3.3" fill="#202534" />
              <circle cx="87.5" cy="133" r="1.5" fill="var(--av-mic, #7cf3c1)" className="agent-mic" />
            </g>
          </g>
        </g>
      </g>
      {/* online status */}
      {!small && <g className="agent-status"><circle cx="160" cy="186" r="9" fill="var(--surface, #fff)" /><circle cx="160" cy="186" r="5.6" fill="var(--good, #1f9a66)" /></g>}
    </svg>
  );
}

function Brows({ mood }: { mood: Mood }) {
  const up = mood === "excited" || mood === "curious" || mood === "love" ? -3 : mood === "thinking" ? 0 : -1;
  const inner = mood === "thinking" ? 2 : 0;
  const cu = mood === "curious" ? -3 : 0;
  return (
    <g stroke="#2a1a17" strokeWidth="3" strokeLinecap="round" fill="none">
      <path d={`M75 ${89 + up} Q83 ${84 + up} 92 ${88 + up + inner}`} />
      <path d={`M108 ${88 + up + cu} Q117 ${84 + up + cu} 125 ${89 + up}`} />
    </g>
  );
}

function Eyes({ mood, blink, closed, peek, g }: { mood: Mood; blink: boolean; closed: boolean; peek: boolean; g: (n: string) => string }) {
  const ink = "#2a1a17";
  const shut = (x: number) => <path key={`s${x}`} d={`M${x - 9} 101 Q${x} 107 ${x + 9} 101`} stroke={ink} strokeWidth="2.6" strokeLinecap="round" fill="none" />;
  if (closed || mood === "sleepy") return <g>{shut(84)}{shut(116)}</g>;
  if (mood === "love" && !peek) {
    const heart = (x: number) => `M${x} 105 C${x - 9} 99 ${x - 7} 92 ${x} 97 C${x + 7} 92 ${x + 9} 99 ${x} 105 Z`;
    return <g fill="#ff5f8f"><path d={heart(84)} /><path d={heart(116)} /></g>;
  }
  const open = (x: number, side: "L" | "R") => (
    <g key={x}>
      <path d={side === "L" ? "M75 101 Q84 93 93 101 Q84 107 75 101 Z" : "M107 101 Q116 93 125 101 Q116 107 107 101 Z"} fill="#fff" />
      <g clipPath={`url(#${g(side === "L" ? "eyeL" : "eyeR")})`}>
        <g style={{ translate: "var(--ex, 0px) var(--ey, 0px)" }}>
          <circle cx={x} cy="100.5" r={mood === "excited" ? 4.9 : 4.5} fill="#5a3826" />
          <circle cx={x} cy="100.5" r="2.4" fill="#140b08" />
          <circle cx={x - 1.6} cy="98.8" r="1.3" fill="#fff" />
        </g>
      </g>
      <path d={side === "L" ? "M74 101 Q84 92 94 100" : "M106 100 Q116 92 126 101"} stroke={ink} strokeWidth="2.4" strokeLinecap="round" fill="none" />
      <path d={side === "L" ? "M74.5 100.5 L72 98.5" : "M125.5 100.5 L128 98.5"} stroke={ink} strokeWidth="1.8" strokeLinecap="round" />
    </g>
  );
  if (blink) return <g>{shut(84)}{shut(116)}</g>;
  if (peek) return <g>{shut(84)}{open(116, "R")}</g>;
  return <g>{open(84, "L")}{open(116, "R")}</g>;
}

function Mouth({ mood }: { mood: Mood }) {
  const lip = "#c8556a";
  switch (mood) {
    case "excited":
    case "love":
      return <g><path d="M88 125 Q100 140 112 125 Q100 128 88 125 Z" fill="#7a2a36" /><path d="M90.5 126 Q100 129 109.5 126 L108 128.5 Q100 131 92 128.5 Z" fill="#fff" /></g>;
    case "curious":
      return <ellipse cx="100" cy="129" rx="4" ry="4.6" fill="#8e3445" />;
    case "thinking":
      return <path d="M91 129 Q101 125 110 128" stroke={lip} strokeWidth="3" strokeLinecap="round" fill="none" />;
    case "sleepy":
      return <path d="M95 129 Q100 131 105 129" stroke={lip} strokeWidth="2.6" strokeLinecap="round" fill="none" />;
    default:
      return <g><path d="M89 126 Q100 135 111 126 Q100 130 89 126 Z" fill={lip} /><path d="M89 126 Q100 135 111 126" stroke="#a33e52" strokeWidth="1.6" strokeLinecap="round" fill="none" /></g>;
  }
}
