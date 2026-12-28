"use client";
import { useEffect, useRef } from "react";
import type { CircuitModel } from "@/lib/replay/circuit";
import type { CarState } from "@/lib/replay/motion";

/** Small circuit map with every car's position; `flags` (the game's race control): is the whole lap under yellow, or from which stations on (m)? */
export function TrackMap({ stage, car, flags }: { stage: { circuit: CircuitModel; cars: CarState[]; painters: Set<() => void> }; car: number | null; flags?: () => { all: boolean; at: readonly { s: number }[] } }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pick = useRef(car), flag = useRef(flags);
  pick.current = car;
  flag.current = flags;
  useEffect(() => {
    const el = ref.current!, g = el.getContext("2d")!, c = stage.circuit.centre;
    const W = 190, H = 130, k = Math.min(2, window.devicePixelRatio || 1);
    el.width = W * k;
    el.height = H * k;
    const x0 = Math.min(...c.x), x1 = Math.max(...c.x), y0 = Math.min(...c.y), y1 = Math.max(...c.y);
    const s = Math.min((W - 16) / (x1 - x0), (H - 16) / (y1 - y0));
    const X = (x: number) => W / 2 + (x - (x0 + x1) / 2) * s, Y = (y: number) => H / 2 - (y - (y0 + y1) / 2) * s;
    const path = new Path2D();
    for (let i = 0; i < c.n; i += 4) path.lineTo(X(c.x[i]), Y(c.y[i]));
    path.closePath();
    let last = 0;
    const paint = () => {
      const now = performance.now();
      if (now - last < 66) return;
      last = now;
      g.setTransform(k, 0, 0, k, 0, 0);
      g.clearRect(0, 0, W, H);
      g.lineJoin = "round";
      g.strokeStyle = "rgba(0,0,0,.6)";
      g.lineWidth = 6;
      g.stroke(path);
      g.strokeStyle = "rgba(255,255,255,.85)";
      g.lineWidth = 2;
      g.stroke(path);
      const f = flag.current?.();
      if (f && (f.all || f.at.length)) {
        g.strokeStyle = "#ffd21f";
        g.lineWidth = f.all ? 2.5 : 5;
        if (f.all) g.stroke(path);
        else for (const y of f.at) {
          g.beginPath();
          for (let m = y.s - 260; m <= y.s + 60; m += 12) { const i = ((Math.round(m / c.step) % c.n) + c.n) % c.n; g.lineTo(X(c.x[i]), Y(c.y[i])); }
          g.stroke();
        }
      }
      const dot = (n: number, r: number) => {
        const m = stage.cars.find((c) => c.number === n);
        if (!m?.shown) return;
        g.beginPath();
        g.arc(X(m.x), Y(m.y), r, 0, 7);
        g.fillStyle = m.d?.color ?? "#ffb000";
        g.strokeStyle = n === pick.current ? "#fff" : "#000";
        g.lineWidth = n === pick.current ? 2 : 1;
        g.fill();
        g.stroke();
      };
      for (const m of stage.cars) if (m.number !== pick.current) dot(m.number, 3);
      if (pick.current !== null) dot(pick.current, 5);
    };
    stage.painters.add(paint);
    return () => void stage.painters.delete(paint);
  }, [stage]);
  return <canvas ref={ref} style={{ width: 190, height: 130 }} aria-label="Map of the circuit with car positions" role="img" />;
}
