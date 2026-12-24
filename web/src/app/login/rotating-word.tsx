"use client";
import { useEffect, useState } from "react";

/** Swaps the highlighted word in the headline every few seconds with a blur-and-rise. */
export function RotatingWord({ words, every = 2400 }: { words: string[]; every?: number }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setI((n) => (n + 1) % words.length), every);
    return () => clearInterval(id);
  }, [words.length, every]);
  return (
    <span className="word-swap" aria-live="off">
      <span key={i} className="text-pop">{words[i]}</span>
    </span>
  );
}
