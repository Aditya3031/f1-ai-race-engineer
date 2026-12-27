/** A circuit's outline: the surveyed centre line, red where a good lap is slow and white where it is fast. */
import { OUTLINES } from "@/lib/game/outlines";

const ramp = (f: number) => { const a = [225, 20, 12], b = [255, 255, 255], k = Math.min(1, Math.max(0, f)) ** 0.8; return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(",")})`; };

export function Outline({ circuit, width = 16, flat, className }: { circuit: number; /** of the stroke, for a drawing 1000 units long */ width?: number; /** one colour, for small sizes */ flat?: string; className?: string }) {
  const o = OUTLINES[circuit], n = o.kmh.length, P = (i: number) => [o.pts[(i % n) * 2], o.pts[(i % n) * 2 + 1]], pad = width * 2.2;
  const all = Array.from({ length: n }, (_, i) => P(i).join(" ")).join("L"), [x0, y0] = P(0), [x1, y1] = P(1), l = Math.hypot(x1 - x0, y1 - y0), nx = (-(y1 - y0) / l) * width * 1.9, ny = ((x1 - x0) / l) * width * 1.9;
  const box = `${-pad} ${-pad} ${o.w + pad * 2} ${o.h + pad * 2}`;
  if (flat) return <svg viewBox={box} className={className} aria-hidden="true"><path d={`M${all}Z`} fill="none" stroke={flat} strokeWidth={width} strokeLinejoin="round" /></svg>;
  return (
    <svg key={circuit} viewBox={box} className={className} role="img" aria-label="Circuit outline, red where cars are slow">
      <path d={`M${all}Z`} fill="none" stroke="rgba(0,0,0,.55)" strokeWidth={width * 2.1} strokeLinejoin="round" />
      <g className="outline-draw" fill="none" strokeLinecap="round" strokeWidth={width}>
        {Array.from({ length: n / 2 }, (_, j) => { const i = j * 2, a = P(i), b = P(i + 1), c = P(i + 2); return <path key={i} d={`M${a}L${b}L${c}`} stroke={ramp((o.kmh[i] - o.slow - 10) / (0.78 * (o.top - o.slow)))} style={{ animationDelay: `${(j / n) * 1300}ms` }} />; })}
      </g>
      <path d={`M${x0 - nx} ${y0 - ny}L${x0 + nx} ${y0 + ny}`} stroke="#fff" strokeWidth={width * 0.55} />
    </svg>
  );
}
