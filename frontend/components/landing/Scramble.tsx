"use client";

import { useEffect, useRef, useState } from "react";

const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/·—";

/**
 * Decode effect: characters churn through random glyphs and lock in
 * left-to-right, like a timing screen acquiring signal.
 */
export default function Scramble({
  text,
  delay = 0,
  className = "",
}: {
  text: string;
  delay?: number;
  className?: string;
}) {
  const [out, setOut] = useState(() => text.replace(/\S/g, " "));
  const frame = useRef(0);

  useEffect(() => {
    let raf = 0;
    let start: number | null = null;
    const lockPerMs = text.length / 900; // full decode in ~0.9s

    const step = (t: number) => {
      if (start === null) start = t + delay;
      const elapsed = t - start;
      if (elapsed < 0) {
        raf = requestAnimationFrame(step);
        return;
      }
      const locked = Math.floor(elapsed * lockPerMs);
      frame.current += 1;
      setOut(
        text
          .split("")
          .map((ch, i) => {
            if (i < locked || ch === " ") return ch;
            return GLYPHS[(frame.current * 7 + i * 13) % GLYPHS.length];
          })
          .join("")
      );
      if (locked < text.length) raf = requestAnimationFrame(step);
      else setOut(text);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [text, delay]);

  return (
    <span className={className} aria-label={text}>
      {out}
    </span>
  );
}
