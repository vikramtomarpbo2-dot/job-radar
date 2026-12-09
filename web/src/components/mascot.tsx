"use client";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/format";

export type Mood = "happy" | "excited" | "curious" | "thinking" | "sleepy" | "love";

/** Sky, the app's mascot: a soft 3D-looking blob whose eyes and head follow the pointer (mouse or touch),
 *  blinks, idles, squishes when tapped and changes expression with `mood`. Pure SVG + CSS, no assets. */
export function Mascot({ size = 220, mood = "happy", welcome = false, className, onClick, track = true, label = "Sky, your job-search companion" }: {
  size?: number; mood?: Mood; welcome?: boolean; className?: string; onClick?: () => void; track?: boolean; label?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const ref = useRef<SVGSVGElement>(null);
  const target = useRef({ x: 0, y: 0 });
  const cur = useRef({ x: 0, y: 0 });
  const lastMove = useRef(0);
  const [blink, setBlink] = useState(false);
  const [squish, setSquish] = useState(0);
  const [tapMood, setTapMood] = useState<Mood | null>(null);
  const [waving, setWaving] = useState(welcome);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const onMove = (e: PointerEvent | TouchEvent) => {
      const el = ref.current;
      if (!el || !track) return;
      const p = "touches" in e ? e.touches[0] : e;
      if (!p) return;
      const r = el.getBoundingClientRect();
      const dx = p.clientX - (r.left + r.width / 2), dy = p.clientY - (r.top + r.height * 0.45);
      const d = Math.max(1, Math.hypot(dx, dy));
      const k = Math.min(1, d / 320);
      target.current = { x: (dx / d) * k, y: (dy / d) * k };
      lastMove.current = performance.now();
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("touchstart", onMove, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: true });
    let raf = 0;
    let wander = { x: 0, y: 0, at: 0 };
    const tick = (t: number) => {
      if (t - lastMove.current > 3500) { // idle: look around now and then
        if (t > wander.at) wander = { x: Math.random() * 1.4 - 0.7, y: Math.random() * 0.8 - 0.3, at: t + 1800 + Math.random() * 2200 };
        target.current = { x: wander.x, y: wander.y };
      }
      const ease = reduce ? 1 : 0.12;
      cur.current.x += (target.current.x - cur.current.x) * ease;
      cur.current.y += (target.current.y - cur.current.y) * ease;
      const el = ref.current;
      if (el) {
        el.style.setProperty("--lx", `${(cur.current.x * 9).toFixed(2)}px`);
        el.style.setProperty("--ly", `${(cur.current.y * 7).toFixed(2)}px`);
        el.style.setProperty("--tilt", `${(cur.current.x * 7).toFixed(2)}deg`);
        el.style.setProperty("--hx", `${(cur.current.x * 4).toFixed(2)}px`);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    let bt: ReturnType<typeof setTimeout>;
    const scheduleBlink = () => {
      bt = setTimeout(() => { setBlink(true); setTimeout(() => setBlink(false), 140); scheduleBlink(); }, 2200 + Math.random() * 3200);
    };
    if (!reduce) scheduleBlink();
    const wt = setTimeout(() => setWaving(false), 2600);
    return () => {
      cancelAnimationFrame(raf); clearTimeout(bt); clearTimeout(wt);
      window.removeEventListener("pointermove", onMove); window.removeEventListener("touchstart", onMove); window.removeEventListener("touchmove", onMove);
    };
  }, [track]);

  function tap() {
    setSquish((n) => n + 1);
    setTapMood(["excited", "love", "happy"][Math.floor(Math.random() * 3)] as Mood);
    setWaving(true);
    setTimeout(() => { setTapMood(null); setWaving(false); }, 1400);
    try { navigator.vibrate?.(12); } catch {}
    onClick?.();
  }

  const m = tapMood ?? mood;
  const eyeY = m === "sleepy" ? 102 : 98;
  return (
    <svg ref={ref} viewBox="0 0 200 210" width={size} height={size * 1.05} role="img" aria-label={label}
      onClick={tap} className={cn("mascot-anim cursor-pointer select-none overflow-visible", welcome && "[animation:hop-in_900ms_cubic-bezier(.34,1.4,.64,1)_both]", className)}
      style={{ WebkitTapHighlightColor: "transparent" }}>
      <defs>
        <radialGradient id={`body-${uid}`} cx="0.36" cy="0.28" r="0.85">
          <stop offset="0" stopColor="#f4faff" />
          <stop offset="0.45" stopColor="#cfe6fb" />
          <stop offset="0.85" stopColor="#a9cff0" />
          <stop offset="1" stopColor="#97c2e8" />
        </radialGradient>
        <radialGradient id={`arm-${uid}`} cx="0.4" cy="0.3" r="0.9">
          <stop offset="0" stopColor="#e6f3ff" />
          <stop offset="1" stopColor="#9fc8ec" />
        </radialGradient>
        <radialGradient id={`shade-${uid}`} cx="0.5" cy="1" r="0.7">
          <stop offset="0" stopColor="#7fb2e0" stopOpacity="0.45" />
          <stop offset="1" stopColor="#7fb2e0" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`floor-${uid}`} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#5c8fc7" stopOpacity="0.28" />
          <stop offset="1" stopColor="#5c8fc7" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* floor shadow */}
      <ellipse cx="100" cy="196" rx="62" ry="9" fill={`url(#floor-${uid})`} />

      <g className="[animation:bob_3.6s_ease-in-out_infinite]">
        <g key={squish} style={{ transformOrigin: "100px 180px", transformBox: "view-box", rotate: "var(--tilt, 0deg)", transition: "rotate 120ms linear" }}
          className={squish ? "[animation:squish_520ms_cubic-bezier(.34,1.4,.64,1)]" : undefined}>
          {/* arms (behind the body) */}
          <ellipse cx="34" cy="132" rx="15" ry="22" fill={`url(#arm-${uid})`} transform="rotate(28 34 132)" />
          <g style={{ transformOrigin: "160px 120px", transformBox: "view-box" }} className={waving ? "[animation:wave_700ms_ease-in-out_3]" : undefined}>
            <ellipse cx="166" cy="132" rx="15" ry="22" fill={`url(#arm-${uid})`} transform="rotate(-28 166 132)" />
          </g>

          {/* body */}
          <path d="M100 26 C148 26 170 62 170 106 C170 134 168 154 161 166 C154 178 139 180 127 174 C117 170 109 173 100 177 C91 173 83 170 73 174 C61 180 46 178 39 166 C32 154 30 134 30 106 C30 62 52 26 100 26 Z"
            fill={`url(#body-${uid})`} />
          <path d="M100 26 C148 26 170 62 170 106 C170 134 168 154 161 166 C154 178 139 180 127 174 C117 170 109 173 100 177 C91 173 83 170 73 174 C61 180 46 178 39 166 C32 154 30 134 30 106 C30 62 52 26 100 26 Z"
            fill={`url(#shade-${uid})`} />
          {/* soft top highlight */}
          <ellipse cx="78" cy="56" rx="30" ry="15" fill="#ffffff" opacity="0.55" style={{ translate: "var(--hx, 0px) 0" }} />

          {/* face follows the pointer */}
          <g style={{ translate: "var(--lx, 0px) var(--ly, 0px)" }}>
            <ellipse cx="64" cy="122" rx="11" ry="6.5" fill="#ff9fc2" opacity={m === "love" || m === "excited" ? 0.75 : 0.45} />
            <ellipse cx="136" cy="122" rx="11" ry="6.5" fill="#ff9fc2" opacity={m === "love" || m === "excited" ? 0.75 : 0.45} />
            <Eyes mood={m} blink={blink} y={eyeY} />
            <Mouth mood={m} />
          </g>
        </g>
      </g>
    </svg>
  );
}

function Eyes({ mood, blink, y }: { mood: Mood; blink: boolean; y: number }) {
  const ink = "#1e2a44";
  if (mood === "sleepy") {
    return <g stroke={ink} strokeWidth="4" strokeLinecap="round" fill="none">
      <path d={`M68 ${y} Q78 ${y + 6} 88 ${y}`} /><path d={`M112 ${y} Q122 ${y + 6} 132 ${y}`} />
    </g>;
  }
  if (mood === "love") {
    const heart = (x: number) => `M${x} ${y + 6} C${x - 12} ${y - 2} ${x - 8} ${y - 12} ${x} ${y - 5} C${x + 8} ${y - 12} ${x + 12} ${y - 2} ${x} ${y + 6} Z`;
    return <g fill="#ff6fa3"><path d={heart(78)} /><path d={heart(122)} /></g>;
  }
  const ry = blink ? 1.2 : mood === "excited" ? 13 : 12;
  const rx = mood === "curious" ? 10 : 9;
  return (
    <g>
      {[78, 122].map((x) => (
        <g key={x}>
          <ellipse cx={x} cy={y} rx={rx} ry={ry} fill={ink} style={{ transition: "ry 80ms linear" }} />
          {!blink && <><circle cx={x - 3} cy={y - 5} r="3.2" fill="#fff" /><circle cx={x + 3} cy={y + 4} r="1.4" fill="#fff" opacity="0.8" /></>}
        </g>
      ))}
    </g>
  );
}

function Mouth({ mood }: { mood: Mood }) {
  const ink = "#1e2a44";
  switch (mood) {
    case "excited":
    case "love":
      return <g><path d="M86 124 Q100 146 114 124 Z" fill={ink} /><path d="M92 134 Q100 141 108 134 Q100 130 92 134 Z" fill="#ff8fb5" /></g>;
    case "curious":
      return <ellipse cx="100" cy="130" rx="5" ry="6" fill={ink} />;
    case "thinking":
      return <path d="M90 130 Q101 125 112 131" stroke={ink} strokeWidth="4" strokeLinecap="round" fill="none" />;
    case "sleepy":
      return <ellipse cx="100" cy="131" rx="4" ry="3" fill={ink} />;
    default:
      return <path d="M86 124 Q100 138 114 124" stroke={ink} strokeWidth="4.5" strokeLinecap="round" fill="none" />;
  }
}
