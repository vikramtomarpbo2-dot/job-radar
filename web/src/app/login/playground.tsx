"use client";
import { useEffect, useRef } from "react";
import { BriefcaseBusiness, MapPin, Sparkles, Send, Star, TrendingUp, Building2, Rocket, BadgeCheck, Zap } from "lucide-react";

/** The sign-in screen's toy box: job cards float around the page like they are in zero gravity.
 *  They drift, bump into each other, dodge your cursor or finger, can be grabbed and thrown,
 *  and burst outwards when tapped. Pure physics on transforms, so it stays at 60 fps. */
const CHIPS = [
  { icon: BriefcaseBusiness, t: "Ops Excellence Lead", s: "Muscat · 94% match" },
  { icon: TrendingUp, t: "Lean Six Sigma", s: "Black Belt roles · 38 new" },
  { icon: MapPin, t: "Pune · Bengaluru", s: "India, hiring now" },
  { icon: Sparkles, t: "AI scored", s: "Every role vs. your CV" },
  { icon: Send, t: "Apply kit ready", s: "Cover note + answers" },
  { icon: Star, t: "Top match", s: "CI Manager · Dubai" },
  { icon: Building2, t: "Steel · Energy · FMCG", s: "Your industries" },
  { icon: Rocket, t: "Immediate joiner", s: "Shown first to recruiters" },
  { icon: BadgeCheck, t: "Interview prep", s: "Mock questions by AI" },
  { icon: Zap, t: "Hourly radar", s: "Gulf + India" },
];

type Body = { x: number; y: number; vx: number; vy: number; w: number; h: number; rot: number; el: HTMLDivElement | null; drag: boolean; seed: number };

export function Playground() {
  const box = useRef<HTMLDivElement>(null);
  const bodies = useRef<Body[]>([]);

  useEffect(() => {
    const host = box.current;
    if (!host) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const W = () => host.clientWidth, H = () => host.clientHeight;
    const small = W() < 700;
    const els = Array.from(host.querySelectorAll<HTMLDivElement>(".float-chip"));
    bodies.current = els.map((el, i) => {
      el.style.display = small && i >= 6 ? "none" : "";
      const w = el.offsetWidth, h = el.offsetHeight;
      return { el, w, h, x: Math.random() * Math.max(1, W() - w), y: Math.random() * Math.max(1, H() - h),
        vx: (Math.random() - 0.5) * 1.2, vy: (Math.random() - 0.5) * 1.2, rot: 0, drag: false, seed: Math.random() * 1000 };
    }).filter((b) => b.el!.style.display !== "none");

    const ptr = { x: -9999, y: -9999, px: 0, py: 0, vx: 0, vy: 0, down: false };
    let grabbed: Body | null = null, grabDX = 0, grabDY = 0, moved = 0;

    const local = (e: PointerEvent) => { const r = host.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const onMove = (e: PointerEvent) => {
      const p = local(e);
      ptr.vx = p.x - ptr.x; ptr.vy = p.y - ptr.y; ptr.x = p.x; ptr.y = p.y;
      if (grabbed) { moved += Math.abs(ptr.vx) + Math.abs(ptr.vy); grabbed.x = p.x - grabDX; grabbed.y = p.y - grabDY; }
    };
    const onLeave = () => { ptr.x = -9999; ptr.y = -9999; };
    const onDown = (e: PointerEvent) => {
      const el = (e.target as Element).closest(".float-chip") as HTMLDivElement | null;
      const b = bodies.current.find((x) => x.el === el);
      if (!b) return;
      const p = local(e);
      ptr.x = p.x; ptr.y = p.y; ptr.vx = 0; ptr.vy = 0;
      grabbed = b; b.drag = true; grabDX = p.x - b.x; grabDY = p.y - b.y; moved = 0;
      el!.setPointerCapture(e.pointerId);
    };
    const onUp = () => {
      if (!grabbed) return;
      const b = grabbed; grabbed = null; b.drag = false;
      if (moved < 6) { // a tap: the card pops and everything nearby is blown outwards
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        for (const o of bodies.current) {
          const dx = o.x + o.w / 2 - cx, dy = o.y + o.h / 2 - cy, d = Math.max(30, Math.hypot(dx, dy));
          const f = o === b ? 0 : Math.min(18, 2600 / d);
          o.vx += (dx / d) * f; o.vy += (dy / d) * f;
        }
        b.vx += (Math.random() - 0.5) * 10; b.vy -= 8;
        b.el!.classList.remove("popped"); void b.el!.offsetWidth; b.el!.classList.add("popped");
        try { navigator.vibrate?.(8); } catch {}
      } else { b.vx = ptr.vx * 0.9; b.vy = ptr.vy * 0.9; } // a throw
    };
    host.addEventListener("pointermove", onMove);
    host.addEventListener("pointerleave", onLeave);
    host.addEventListener("pointerdown", onDown);
    addEventListener("pointerup", onUp);
    addEventListener("pointercancel", onUp);

    // headline and form are solid obstacles: cards bounce off them instead of covering the text
    let walls: { l: number; t: number; r: number; b: number }[] = [];
    const readWalls = () => {
      const hr = host.getBoundingClientRect();
      walls = Array.from(document.querySelectorAll<HTMLElement>("[data-keepout]")).map((el) => {
        const r = el.getBoundingClientRect();
        return { l: r.left - hr.left - 8, t: r.top - hr.top - 8, r: r.right - hr.left + 8, b: r.bottom - hr.top + 8 };
      });
    };
    readWalls();

    let raf = 0, t = 0;
    const step = () => {
      t += 1;
      if (t % 30 === 0) readWalls();
      const w = W(), h = H(), list = bodies.current;
      for (const b of list) {
        if (!b.drag) {
          // gentle zero-gravity wander
          b.vx += Math.sin((t + b.seed) * 0.011) * 0.012;
          b.vy += Math.cos((t + b.seed * 1.7) * 0.013) * 0.012;
          // dodge the pointer
          const cx = b.x + b.w / 2, cy = b.y + b.h / 2, dx = cx - ptr.x, dy = cy - ptr.y, d = Math.hypot(dx, dy), R = 150;
          if (d < R && d > 0.1) { const f = (1 - d / R) * 1.6; b.vx += (dx / d) * f; b.vy += (dy / d) * f; }
          b.vx *= 0.975; b.vy *= 0.975;
          const sp = Math.hypot(b.vx, b.vy); if (sp > 26) { b.vx *= 26 / sp; b.vy *= 26 / sp; }
          b.x += b.vx; b.y += b.vy;
          // walls
          if (b.x < 0) { b.x = 0; b.vx = Math.abs(b.vx) * 0.8; }
          if (b.y < 0) { b.y = 0; b.vy = Math.abs(b.vy) * 0.8; }
          if (b.x > w - b.w) { b.x = w - b.w; b.vx = -Math.abs(b.vx) * 0.8; }
          if (b.y > h - b.h) { b.y = h - b.h; b.vy = -Math.abs(b.vy) * 0.8; }
          for (const k of walls) {
            const ox = Math.min(b.x + b.w, k.r) - Math.max(b.x, k.l), oy = Math.min(b.y + b.h, k.b) - Math.max(b.y, k.t);
            if (ox > 0 && oy > 0) {
              if (ox < oy) { const left = b.x + b.w / 2 < (k.l + k.r) / 2; b.x += left ? -ox : ox; b.vx = (left ? -1 : 1) * Math.max(0.6, Math.abs(b.vx) * 0.7); }
              else { const up = b.y + b.h / 2 < (k.t + k.b) / 2; b.y += up ? -oy : oy; b.vy = (up ? -1 : 1) * Math.max(0.6, Math.abs(b.vy) * 0.7); }
            }
          }
        }
      }
      // soft collisions between cards
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i], c = list[j];
        const ox = Math.min(a.x + a.w, c.x + c.w) - Math.max(a.x, c.x), oy = Math.min(a.y + a.h, c.y + c.h) - Math.max(a.y, c.y);
        if (ox > 0 && oy > 0) {
          const push = 0.08;
          if (ox < oy) { const s = a.x < c.x ? -1 : 1; if (!a.drag) a.vx += s * ox * push; if (!c.drag) c.vx -= s * ox * push; }
          else { const s = a.y < c.y ? -1 : 1; if (!a.drag) a.vy += s * oy * push; if (!c.drag) c.vy -= s * oy * push; }
        }
      }
      for (const b of list) {
        b.rot += ((b.drag ? ptr.vx * 0.8 : b.vx * 2.2) - b.rot) * 0.15;
        b.el!.style.transform = `translate3d(${b.x.toFixed(1)}px, ${b.y.toFixed(1)}px, 0) rotate(${Math.max(-18, Math.min(18, b.rot)).toFixed(2)}deg) scale(${b.drag ? 1.08 : 1})`;
      }
      raf = requestAnimationFrame(step);
    };
    if (reduce) { for (const b of bodies.current) b.el!.style.transform = `translate3d(${b.x}px, ${b.y}px, 0)`; }
    else raf = requestAnimationFrame(step);

    const onResize = () => { for (const b of bodies.current) { b.x = Math.min(b.x, W() - b.w); b.y = Math.min(b.y, H() - b.h); } };
    addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      host.removeEventListener("pointermove", onMove); host.removeEventListener("pointerleave", onLeave); host.removeEventListener("pointerdown", onDown);
      removeEventListener("pointerup", onUp); removeEventListener("pointercancel", onUp); removeEventListener("resize", onResize);
    };
  }, []);

  return (
    <div ref={box} className="absolute inset-0 overflow-hidden" aria-hidden="true">
      {CHIPS.map(({ icon: Icon, t, s }) => (
        <div key={t} className="float-chip">
          <span className="glass-strong flex items-center gap-2.5 rounded-[18px] py-2 pl-2 pr-4 shadow-[var(--shadow)]">
            <span className="grid h-9 w-9 place-items-center rounded-[12px] btn-grad"><Icon size={16} /></span>
            <span className="leading-tight">
              <span className="block whitespace-nowrap text-[13px] font-extrabold">{t}</span>
              <span className="block whitespace-nowrap text-[11px] text-muted">{s}</span>
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}
