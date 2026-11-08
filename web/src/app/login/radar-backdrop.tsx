"use client";
import { useEffect, useRef } from "react";

/* A live "scan": a radar sweep circles the screen and job openings ping as it passes them. */

const BLIPS = [
  ["Continuous Improvement Engineer", "Muscat", 91], ["Lean Six Sigma Lead", "Sohar", 86],
  ["Operational Excellence Analyst", "Dubai", 82], ["Process Engineer", "Pune", 77],
  ["Business Analyst", "Gurugram", 74], ["Kaizen Facilitator", "Duqm", 71],
  ["Production Planner", "Noida", 68], ["Quality Engineer", "Bengaluru", 64],
  ["OpEx Consultant", "Riyadh", 79], ["Industrial Engineer", "Salalah", 72],
  ["Supply Chain Analyst", "Doha", 66], ["Manufacturing Excellence", "Chennai", 84],
] as const;

type Blip = { a: number; r: number; title: string; city: string; score: number; lit: number };

export function RadarBackdrop() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let w = 0, h = 0, cx = 0, cy = 0, R = 0, dpr = 1, raf = 0, last = performance.now(), sweep = -Math.PI / 2;
    const blips: Blip[] = BLIPS.map(([title, city, score], i) => ({
      a: (i / BLIPS.length) * Math.PI * 2 + (i % 3) * 0.21,
      r: 0.32 + ((i * 37) % 60) / 100,
      title, city, score, lit: reduce ? 0.7 : 0,
    }));

    const css = (name: string, fallback: string) =>
      getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

    function size() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth; h = window.innerHeight;
      canvas!.width = w * dpr; canvas!.height = h * dpr;
      canvas!.style.width = `${w}px`; canvas!.style.height = `${h}px`;
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      cx = w / 2; cy = h / 2;
      R = Math.hypot(w, h) * 0.46;
    }

    function rgba(hex: string, a: number) {
      const m = hex.replace("#", "");
      const n = parseInt(m.length === 3 ? m.split("").map((c) => c + c).join("") : m, 16);
      return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
    }

    function frame(now: number) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const lagoon = css("--lagoon", "#2fd3c0");
      const amber = css("--amber", "#f4ab4a");
      const text = css("--text", "#eaf3f6");
      const light = document.documentElement.dataset.theme === "light";

      ctx!.clearRect(0, 0, w, h);

      // rings and cross-hairs
      ctx!.lineWidth = 1;
      for (let i = 1; i <= 5; i++) {
        ctx!.strokeStyle = rgba(light ? "#0d2230" : "#ffffff", light ? 0.07 : 0.05 + (i === 5 ? 0.02 : 0));
        ctx!.beginPath(); ctx!.arc(cx, cy, (R * i) / 5, 0, Math.PI * 2); ctx!.stroke();
      }
      ctx!.beginPath();
      ctx!.moveTo(cx - R, cy); ctx!.lineTo(cx + R, cy); ctx!.moveTo(cx, cy - R); ctx!.lineTo(cx, cy + R);
      ctx!.stroke();

      // sweep
      if (!reduce) {
        sweep = (sweep + dt * 0.55) % (Math.PI * 2);
        const tail = 1.1;
        if ("createConicGradient" in ctx!) {
          const g = ctx!.createConicGradient(sweep - tail, cx, cy);
          g.addColorStop(0, rgba(lagoon, 0));
          g.addColorStop(tail / (Math.PI * 2), rgba(lagoon, light ? 0.22 : 0.28));
          g.addColorStop(tail / (Math.PI * 2) + 0.0001, rgba(lagoon, 0));
          g.addColorStop(1, rgba(lagoon, 0));
          ctx!.fillStyle = g;
          ctx!.beginPath(); ctx!.moveTo(cx, cy); ctx!.arc(cx, cy, R, sweep - tail, sweep); ctx!.closePath(); ctx!.fill();
        }
        ctx!.strokeStyle = rgba(lagoon, 0.55);
        ctx!.lineWidth = 1.5;
        ctx!.beginPath(); ctx!.moveTo(cx, cy); ctx!.lineTo(cx + Math.cos(sweep) * R, cy + Math.sin(sweep) * R); ctx!.stroke();
      }

      // blips
      ctx!.font = `500 12px ${getComputedStyle(document.body).fontFamily}`;
      for (const b of blips) {
        if (!reduce) {
          const diff = (sweep - b.a + Math.PI * 4) % (Math.PI * 2);
          if (diff < dt * 0.55 + 0.002) b.lit = 1;
          b.lit = Math.max(0, b.lit - dt * 0.28);
        }
        if (b.lit <= 0.02) continue;
        const x = cx + Math.cos(b.a) * b.r * R;
        const y = cy + Math.sin(b.a) * b.r * R;
        if (x < 8 || x > w - 8 || y < 8 || y > h - 8) continue;
        const tone = b.score >= 75 ? lagoon : amber;
        const pulse = 1 - b.lit;
        ctx!.fillStyle = rgba(tone, 0.18 * b.lit);
        ctx!.beginPath(); ctx!.arc(x, y, 6 + pulse * 22, 0, Math.PI * 2); ctx!.fill();
        ctx!.fillStyle = rgba(tone, 0.95 * b.lit);
        ctx!.beginPath(); ctx!.arc(x, y, 3.5, 0, Math.PI * 2); ctx!.fill();
        if (w > 640) {
          const label = `${b.title}, ${b.city}`;
          const tx = x + 12, ty = y + 4;
          ctx!.fillStyle = rgba(text, 0.75 * b.lit);
          ctx!.fillText(label, tx, ty);
          ctx!.fillStyle = rgba(tone, 0.95 * b.lit);
          ctx!.fillText(`${b.score}%`, tx + ctx!.measureText(label).width + 8, ty);
        }
      }
      if (!reduce) raf = requestAnimationFrame(frame);
    }

    size();
    frame(performance.now());
    const onResize = () => { size(); if (reduce) frame(performance.now()); };
    const onVisible = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden && !reduce) { last = performance.now(); raf = requestAnimationFrame(frame); }
    };
    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none fixed inset-0 -z-[1]" />;
}
