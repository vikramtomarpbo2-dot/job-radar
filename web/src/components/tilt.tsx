"use client";
import Link from "next/link";
import { useRef, type ComponentProps } from "react";
import { cn } from "@/lib/format";

/** Pointer handlers that tilt a card in 3D and move its spotlight (mouse/pen only; touch and reduced motion stay flat). */
function useTilt(max: number) {
  const frame = useRef(0);
  function onPointerMove(e: React.PointerEvent<HTMLElement>) {
    const el = e.currentTarget;
    if (e.pointerType === "touch" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      el.dataset.active = "";
      el.style.setProperty("--rx", `${(0.5 - y) * max}deg`);
      el.style.setProperty("--ry", `${(x - 0.5) * max}deg`);
      el.style.setProperty("--mx", `${x * 100}%`);
      el.style.setProperty("--my", `${y * 100}%`);
    });
  }
  function onPointerLeave(e: React.PointerEvent<HTMLElement>) {
    const el = e.currentTarget;
    cancelAnimationFrame(frame.current);
    delete el.dataset.active;
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--ry", "0deg");
  }
  return { onPointerMove, onPointerLeave };
}

/** A card that tilts in 3D under the pointer. */
export function Tilt({ max = 7, className, ...rest }: ComponentProps<"div"> & { max?: number }) {
  return <div {...rest} {...useTilt(max)} className={cn("tilt", className)} />;
}

/** The same card as a link. Two components rather than an `as` prop: server pages can't pass a component
 *  (such as next/link) to a client one, and trying to crashes the whole page when it's opened. */
export function TiltLink({ max = 7, className, ...rest }: ComponentProps<typeof Link> & { max?: number }) {
  return <Link {...rest} {...useTilt(max)} className={cn("tilt", className)} />;
}
