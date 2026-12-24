"use client";
import { useEffect } from "react";

/** Page-wide motion layer:
 *  - a soft light that follows the pointer across the backdrop (--mx/--my on <html>)
 *  - every glass card gets a moving specular highlight under the pointer (--gx/--gy on the card)
 *  - elements marked [data-tilt] lean towards the pointer in 3D
 *  - a ripple of light wherever you tap
 *  All of it is skipped when the device asks for reduced motion. */
export function Ambient() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const root = document.documentElement;
    let raf = 0, px = innerWidth / 2, py = innerHeight / 3, sx = px, sy = py;
    let lastCard: HTMLElement | null = null, lastTilt: HTMLElement | null = null;

    const onMove = (e: PointerEvent) => {
      px = e.clientX; py = e.clientY;
      const t = e.target as Element | null;
      const card = t?.closest?.(".glass, .glass-strong, .tile, .spot") as HTMLElement | null;
      if (card) {
        const r = card.getBoundingClientRect();
        card.style.setProperty("--gx", `${e.clientX - r.left}px`);
        card.style.setProperty("--gy", `${e.clientY - r.top}px`);
        card.dataset.lit = "1";
      }
      if (lastCard && lastCard !== card) delete lastCard.dataset.lit;
      lastCard = card;

      const tilt = t?.closest?.("[data-tilt]") as HTMLElement | null;
      if (tilt && e.pointerType === "mouse") {
        const r = tilt.getBoundingClientRect();
        const k = Number(tilt.dataset.tilt || 8);
        const nx = (e.clientX - r.left) / r.width - 0.5, ny = (e.clientY - r.top) / r.height - 0.5;
        tilt.style.setProperty("--ry", `${(nx * k).toFixed(2)}deg`);
        tilt.style.setProperty("--rx", `${(-ny * k).toFixed(2)}deg`);
      }
      if (lastTilt && lastTilt !== tilt) { lastTilt.style.setProperty("--rx", "0deg"); lastTilt.style.setProperty("--ry", "0deg"); }
      lastTilt = tilt;
    };

    const loop = () => {
      sx += (px - sx) * 0.08; sy += (py - sy) * 0.08;
      root.style.setProperty("--mx", `${sx.toFixed(1)}px`);
      root.style.setProperty("--my", `${sy.toFixed(1)}px`);
      raf = requestAnimationFrame(loop);
    };

    const onDown = (e: PointerEvent) => {
      const dot = document.createElement("span");
      dot.className = "tap-ripple";
      dot.style.left = `${e.clientX}px`; dot.style.top = `${e.clientY}px`;
      document.body.appendChild(dot);
      setTimeout(() => dot.remove(), 750);
    };

    addEventListener("pointermove", onMove, { passive: true });
    addEventListener("pointerdown", onDown, { passive: true });
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); removeEventListener("pointermove", onMove); removeEventListener("pointerdown", onDown); };
  }, []);
  return null;
}
