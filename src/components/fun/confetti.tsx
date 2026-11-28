"use client";

import { useEffect, useMemo, useState } from "react";

const COLORS = ["var(--mint)", "var(--sun)", "var(--coral)", "var(--sky)", "var(--pink)", "var(--lilac)"];

/** Small seeded PRNG so server and client render the same pieces. */
function rng(seed: number) {
  let value = seed % 2147483647 || 1;
  return () => (value = (value * 16807) % 2147483647) / 2147483647;
}

/**
 * One-shot celebration burst for real reward moments (a strong result, a submitted exam).
 * Pure CSS animation, removed after it lands; hidden entirely with reduced motion.
 */
export function Confetti({ pieces = 90, seed = 7, duration = 4200 }: { pieces?: number; seed?: number; duration?: number }) {
  const [show, setShow] = useState(true);
  useEffect(() => {
    const timer = window.setTimeout(() => setShow(false), duration);
    return () => window.clearTimeout(timer);
  }, [duration]);
  const items = useMemo(() => {
    const random = rng(seed);
    return Array.from({ length: pieces }, (_, i) => ({
      left: random() * 100, delay: random() * 0.7, fall: 2.2 + random() * 1.6, drift: (random() - 0.5) * 220,
      spin: (random() > 0.5 ? 1 : -1) * (360 + random() * 720), size: 6 + random() * 7, round: random() > 0.7,
      color: COLORS[i % COLORS.length],
    }));
  }, [pieces, seed]);
  if (!show) return null;
  return <div className="confetti" aria-hidden="true">
    {items.map((item, i) => <span key={i} style={{
      left: `${item.left}%`, width: item.size, height: item.round ? item.size : item.size * 1.6, background: item.color,
      borderRadius: item.round ? "50%" : 2, animationDelay: `${item.delay}s`, animationDuration: `${item.fall}s`,
      ["--drift" as string]: `${item.drift}px`, ["--spin" as string]: `${item.spin}deg`,
    }} />)}
  </div>;
}
