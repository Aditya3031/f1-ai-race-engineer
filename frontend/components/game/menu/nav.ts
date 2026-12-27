"use client";
/** Moving through the menus without a mouse: arrow keys, or a controller's pad and stick. */
import { useEffect, useRef, type RefObject } from "react";
import { pads } from "../input";

type Way = "up" | "down" | "left" | "right";
const CAN = "button:not([disabled]), a[href], input:not([disabled]), select, [tabindex='0']";

/** The nearest thing in that direction, things straight ahead first. */
export function step(root: HTMLElement, way: Way) {
  const all = [...root.querySelectorAll<HTMLElement>(CAN)].filter((e) => e.offsetParent !== null), at = document.activeElement as HTMLElement | null;
  if (!at || !root.contains(at) || at === root) { (root.querySelector<HTMLElement>("[data-first]") ?? all[0])?.focus(); return; }
  const a = at.getBoundingClientRect(), across = way === "left" || way === "right", sign = way === "right" || way === "down" ? 1 : -1;
  let best: HTMLElement | null = null, least = Infinity;
  for (const e of all) {
    if (e === at) continue;
    const b = e.getBoundingClientRect();
    const ahead = across ? sign * ((b.left + b.right) / 2 - (a.left + a.right) / 2) : sign * ((b.top + b.bottom) / 2 - (a.top + a.bottom) / 2);
    if (ahead < 4) continue;
    // distance between the edges sideways: 0 while they overlap
    const beside = across ? Math.max(0, Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom)) : Math.max(0, Math.max(a.left, b.left) - Math.min(a.right, b.right));
    const d = ahead + beside * 3;
    if (d < least) { least = d; best = e; }
  }
  best?.focus();
  best?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

const nudge = (e: HTMLInputElement, by: number) => {
  const before = e.value;
  if (by > 0) e.stepUp(); else e.stepDown();
  // React listens to the native setter, so hand the new value over the way a drag would
  const v = e.value;
  if (v === before) return;
  e.value = before;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(e, v);
  e.dispatchEvent(new Event("input", { bubbles: true }));
};

export function useNav(root: RefObject<HTMLElement | null>, onBack: (() => void) | null, off = false) {
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    if (off) return;
    const go = (way: Way) => {
      const r = root.current, at = document.activeElement;
      if (!r) return;
      if (at instanceof HTMLInputElement && at.type === "range" && (way === "left" || way === "right")) nudge(at, way === "right" ? 1 : -1);
      else step(r, way);
    };
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement, typing = t instanceof HTMLInputElement && t.type !== "range" && t.type !== "checkbox";
      if (e.key === "Escape" && back.current) { e.preventDefault(); back.current(); return; }
      if (typing) return;
      const way = ({ ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" } as Record<string, Way>)[e.key];
      if (!way || (t instanceof HTMLInputElement && (way === "left" || way === "right"))) return;
      e.preventDefault();
      go(way);
    };
    let raf = 0, held = "", since = 0, again = 0;
    const was = new Set<number>();
    const poll = (now: number) => {
      raf = requestAnimationFrame(poll);
      const p = pads().find((q) => q.mapping === "standard") ?? pads()[0];
      if (!p) return;
      const down = (b: number) => !!p.buttons[b]?.pressed, x = p.axes[0] ?? 0, y = p.axes[1] ?? 0;
      const way = down(12) || y < -0.6 ? "up" : down(13) || y > 0.6 ? "down" : down(14) || x < -0.6 ? "left" : down(15) || x > 0.6 ? "right" : "";
      if (way !== held) { held = way; since = now; again = now + 380; if (way) go(way as Way); } else if (way && now > again) { again = now + 110; go(way as Way); }
      void since;
      for (const b of [0, 1]) {
        if (!down(b)) { was.delete(b); continue; }
        if (was.has(b)) continue;
        was.add(b);
        if (b === 1) back.current?.();
        else { const at = document.activeElement as HTMLElement | null; if (at && root.current?.contains(at)) at.click(); else step(root.current!, "down"); }
      }
    };
    // a button still held from the screen before must not press anything here
    for (const p of pads()) for (const b of [0, 1]) if (p.buttons[b]?.pressed) was.add(b);
    raf = requestAnimationFrame(poll);
    window.addEventListener("keydown", key);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("keydown", key); };
  }, [root, off]);
}
