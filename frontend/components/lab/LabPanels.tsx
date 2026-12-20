"use client";

/**
 * DOM side of the circuit lab: fastest-lap cards, live readouts, distance-
 * synced telemetry traces and the head-to-head comparison. Cursors and
 * readouts follow the shared Playback clock through refs.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  channelAt,
  fmtLap,
  sectorColor,
  stepAt,
  timeAtDistance,
  type LabDriver,
  type LabPayload,
} from "@/lib/lab";
import type { Playback } from "./playback";

// --- lap cards ---------------------------------------------------------------------

export function LapCards({ lab, colors, follow, setFollow }: { lab: LabPayload; colors: Record<string, string>; follow: string; setFollow: (c: string) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {lab.drivers.map((d) => {
        const allPb = d.sector_flags.every((f) => f !== null);
        return (
          <button
            key={d.code}
            onClick={() => setFollow(d.code)}
            className={`text-left border bg-panel/90 p-3 transition-colors relative overflow-hidden ${follow === d.code ? "border-white/40" : "border-edge hover:border-white/20"}`}
          >
            <span className="absolute inset-y-0 left-0 w-1" style={{ background: colors[d.code] }} />
            <div className="flex items-baseline justify-between gap-2 pl-2">
              <div>
                <div className="font-display font-black italic text-lg leading-none text-neutral-100">{d.code}</div>
                <div className="font-mono text-[10px] uppercase tracking-[0.15em] text-neutral-500 mt-1 truncate">
                  {d.name ?? d.code} · {d.team ?? "—"}
                </div>
              </div>
              <div className="text-right">
                <div className="font-mono text-xl text-neutral-100 tabular-nums">{fmtLap(d.best_lap_s)}</div>
                <div className={`font-mono text-[11px] tabular-nums ${d.delta_to_fastest_s === 0 ? "text-[#b25bff]" : "text-neutral-400"}`}>
                  {d.delta_to_fastest_s === 0 ? "FASTEST" : `+${d.delta_to_fastest_s.toFixed(3)}`}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1 mt-3 pl-2">
              {d.sectors_s.map((s, i) => (
                <div key={i} className="bg-black/30 px-1.5 py-1">
                  <div className="font-mono text-[9px] text-neutral-500">S{i + 1}</div>
                  <div className="font-mono text-[12px] tabular-nums" style={{ color: s == null ? "#777" : sectorColor(d.sector_flags[i]) }}>
                    {s == null ? "—" : s.toFixed(3)}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-3 mt-2 pl-2 font-mono text-[10px] text-neutral-400">
              <span>MAX {d.max_speed_kmh.toFixed(0)} km/h</span>
              <span>AVG {d.avg_speed_kmh.toFixed(1)} km/h</span>
              <span className="ml-auto px-1 border border-[#3ddc84]/50 text-[#3ddc84]" title="This is the driver's personal best lap of the session">
                PB{allPb ? " · ALL SECTORS" : ""}
              </span>
            </div>
            <div className="pl-2 mt-1 font-mono text-[9px] text-neutral-600">LAP {d.lap_number}</div>
          </button>
        );
      })}
    </div>
  );
}

// --- live readouts -------------------------------------------------------------------

export function LiveReadouts({ lab, colors, playback }: { lab: LabPayload; colors: Record<string, string>; playback: Playback }) {
  const [t, setT] = useState(0);
  useEffect(() => {
    let last = 0;
    return playback.subscribe((v) => {
      const now = performance.now();
      if (now - last > 80) {
        last = now;
        setT(v);
      }
    });
  }, [playback]);
  const sectorEnds = lab.track.sector_ends_m;
  const ref = lab.drivers[0];
  return (
    <div className="space-y-1.5">
      {lab.drivers.map((d) => {
        const tt = Math.min(t, d.best_lap_s);
        const finished = t >= d.best_lap_s;
        const speed = channelAt(d, "speed", tt) ?? 0;
        const thr = channelAt(d, "throttle", tt) ?? 0;
        const brake = stepAt(d, "brake", tt) ?? 0;
        const gear = stepAt(d, "gear", tt) ?? 0;
        const rpm = channelAt(d, "rpm", tt);
        const drs = stepAt(d, "drs", tt);
        const s = finished ? lab.track.length_m : channelAt(d, "s", tt) ?? 0;
        const sector = s < (sectorEnds[0] ?? Infinity) ? 1 : s < (sectorEnds[1] ?? Infinity) ? 2 : 3;
        // live gap at this car's position, from the timing-anchored delta trace
        const tr = lab.delta_to_reference[d.code];
        const gap = d.code === ref.code || !tr ? null : interpDelta(tr, s);
        return (
          <div key={d.code} className="bg-black/55 backdrop-blur border border-white/10 px-2 py-1.5 w-[230px]">
            <div className="flex items-center gap-2 font-mono text-[11px]">
              <span className="w-1.5 h-3.5" style={{ background: colors[d.code] }} />
              <span className="font-bold text-white">{d.code}</span>
              <span className="text-neutral-400">S{sector}</span>
              <span className="ml-auto text-neutral-300 tabular-nums">
                {finished ? fmtLap(d.best_lap_s) : `${tt.toFixed(1)}s`}
              </span>
            </div>
            <div className="flex items-end gap-2 mt-1">
              <div className="font-mono text-2xl leading-none text-white tabular-nums w-[64px]">{speed.toFixed(0)}</div>
              <div className="font-mono text-[9px] text-neutral-500 leading-tight pb-0.5">KM/H</div>
              <div className="font-display font-black text-2xl leading-none text-white ml-auto w-5 text-right">{gear || "N"}</div>
            </div>
            <div className="mt-1.5 space-y-0.5">
              <Bar label="THR" value={thr / 100} color="#3ddc84" />
              <div className="flex items-center gap-1.5 font-mono text-[9px] text-neutral-500">
                <span className="w-6">BRK</span>
                <span className={`h-1.5 flex-1 ${brake ? "bg-[#ff3b30]" : "bg-white/10"}`} />
                <span className="w-14 text-right">{rpm != null ? `${(rpm / 1000).toFixed(1)}k rpm` : "rpm n/a"}</span>
              </div>
              <div className="flex items-center gap-1.5 font-mono text-[9px] text-neutral-500">
                <span className="w-6">LAP</span>
                <span className="h-1 flex-1 bg-white/10 relative">
                  <span className="absolute inset-y-0 left-0 bg-white/70" style={{ width: `${Math.min(100, (s / lab.track.length_m) * 100)}%` }} />
                </span>
                <span className={`w-14 text-right ${drs === 1 ? "text-[#2ee6d6]" : ""}`}>
                  {drs == null ? "DRS n/a" : drs ? "DRS OPEN" : "DRS —"}
                </span>
              </div>
              {gap != null && !finished && (
                <div className="font-mono text-[9px] text-neutral-400 tabular-nums">
                  vs {ref.code}: <span className={gap > 0 ? "text-[#ff6b6b]" : "text-[#3ddc84]"}>{gap >= 0 ? "+" : ""}{gap.toFixed(3)}s</span>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function interpDelta(tr: { s: number[]; delta: number[] }, s: number): number {
  const xs = tr.s;
  if (!xs.length) return 0;
  if (s <= xs[0]) return tr.delta[0];
  if (s >= xs[xs.length - 1]) return tr.delta[xs.length - 1];
  const i = Math.min(xs.length - 2, Math.floor((s - xs[0]) / (xs[1] - xs[0])));
  const u = (s - xs[i]) / (xs[i + 1] - xs[i]);
  return tr.delta[i] + (tr.delta[i + 1] - tr.delta[i]) * u;
}

function Bar({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="flex items-center gap-1.5 font-mono text-[9px] text-neutral-500">
      <span className="w-6">{label}</span>
      <span className="h-1.5 flex-1 bg-white/10 relative">
        <span className="absolute inset-y-0 left-0" style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, background: color }} />
      </span>
      <span className="w-14 text-right tabular-nums">{(value * 100).toFixed(0)}%</span>
    </div>
  );
}

// --- telemetry traces -------------------------------------------------------------------

const W = 1000;

type Channel = { key: string; label: string; unit: string; height: number; get: (d: LabDriver) => (number | null)[] | null; min?: number; max?: number; step?: boolean };

function pathFor(xs: number[], ys: (number | null)[], L: number, h: number, lo: number, hi: number, step = false) {
  let d = "";
  let pen = false;
  let prevY = 0;
  for (let i = 0; i < xs.length; i++) {
    const v = ys[i];
    if (v == null || xs[i] < 0 || xs[i] > L) {
      pen = false;
      continue;
    }
    const x = (xs[i] / L) * W;
    const y = h - ((v - lo) / (hi - lo || 1)) * (h - 4) - 2;
    if (!pen) d += `M${x.toFixed(1)},${y.toFixed(1)}`;
    else if (step) d += `H${x.toFixed(1)}V${y.toFixed(1)}`;
    else d += `L${x.toFixed(1)},${y.toFixed(1)}`;
    pen = true;
    prevY = y;
  }
  void prevY;
  return d;
}

export function TelemetryTraces({
  lab,
  colors,
  playback,
  follow,
}: {
  lab: LabPayload;
  colors: Record<string, string>;
  playback: Playback;
  follow: string;
}) {
  const L = lab.track.length_m;
  const channels: Channel[] = useMemo(() => {
    const list: Channel[] = [
      { key: "speed", label: "Speed", unit: "km/h", height: 120, get: (d) => d.samples.speed },
      { key: "throttle", label: "Throttle", unit: "%", height: 56, get: (d) => d.samples.throttle, min: 0, max: 100 },
      { key: "brake", label: "Brake (on/off)", unit: "", height: 30, get: (d) => d.samples.brake, min: 0, max: 1, step: true },
      { key: "gear", label: "Gear", unit: "", height: 56, get: (d) => d.samples.gear, min: 1, max: 8, step: true },
    ];
    if (lab.drivers.some((d) => d.samples.rpm)) list.push({ key: "rpm", label: "RPM", unit: "", height: 56, get: (d) => d.samples.rpm });
    if (lab.drivers.some((d) => d.samples.drs)) list.push({ key: "drs", label: "DRS", unit: "", height: 24, get: (d) => d.samples.drs, min: 0, max: 1, step: true });
    return list;
  }, [lab]);

  const ranges = useMemo(
    () =>
      Object.fromEntries(
        channels.map((c) => {
          if (c.min != null && c.max != null) return [c.key, [c.min, c.max]];
          const vals = lab.drivers.flatMap((d) => (c.get(d) ?? []).filter((v): v is number => v != null));
          return [c.key, [Math.min(...vals) * 0.96, Math.max(...vals) * 1.02]];
        }),
      ),
    [channels, lab],
  );

  const deltaRange = useMemo(() => {
    const vals = Object.values(lab.delta_to_reference).flatMap((d) => d.delta);
    const m = Math.max(0.1, ...vals.map(Math.abs));
    return [-m, m] as [number, number];
  }, [lab]);

  // cursor follows the followed car's lap distance
  const cursorRefs = useRef<(SVGLineElement | null)[]>([]);
  const followed = lab.drivers.find((d) => d.code === follow) ?? lab.drivers[0];
  useEffect(
    () =>
      playback.subscribe((t) => {
        const s = channelAt(followed, "s", Math.min(t, followed.best_lap_s)) ?? 0;
        const x = (Math.max(0, Math.min(L, s)) / L) * W;
        cursorRefs.current.forEach((el) => el?.setAttribute("x1", String(x)));
        cursorRefs.current.forEach((el) => el?.setAttribute("x2", String(x)));
      }),
    [playback, followed, L],
  );

  const scrub = (e: React.MouseEvent<SVGSVGElement>) => {
    if (e.type === "mousemove" && e.buttons !== 1) return;
    const r = e.currentTarget.getBoundingClientRect();
    const s = ((e.clientX - r.left) / r.width) * L;
    playback.playing = false;
    playback.set(timeAtDistance(followed, s));
  };

  const ticks = (
    <>
      {lab.track.sector_ends_m.map((s, i) => (
        <line key={`sec${i}`} x1={(s / L) * W} x2={(s / L) * W} y1={0} y2={1000} stroke={i ? "#2ee6d6" : "#f5c518"} strokeOpacity={0.35} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
      ))}
      {lab.track.corners.map((c) => (
        <line key={`c${c.number}${c.letter}`} x1={(c.s_m / L) * W} x2={(c.s_m / L) * W} y1={0} y2={1000} stroke="#ffffff" strokeOpacity={0.06} vectorEffect="non-scaling-stroke" />
      ))}
    </>
  );

  let cursorIdx = 0;
  const row = (key: string, label: string, unit: string, height: number, body: React.ReactNode, extra?: React.ReactNode) => (
    <div key={key} className="flex items-stretch gap-2 min-w-0">
      <div className="w-24 shrink-0 font-mono text-[10px] uppercase tracking-[0.12em] text-neutral-500 pt-1">
        {label}
        {unit && <span className="block normal-case tracking-normal text-neutral-600">{unit}</span>}
        {extra}
      </div>
      <svg
        viewBox={`0 0 ${W} ${height}`}
        preserveAspectRatio="none"
        className="flex-1 min-w-0 w-full bg-black/25 border border-white/5 cursor-crosshair"
        style={{ height }}
        onMouseDown={scrub}
        onMouseMove={scrub}
      >
        {ticks}
        {body}
        <line ref={(el) => void (cursorRefs.current[cursorIdx++] = el)} x1={0} x2={0} y1={0} y2={height} stroke="#ffffff" strokeOpacity={0.8} vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );

  return (
    <div className="space-y-1">
      {channels.map((c) => {
        const [lo, hi] = ranges[c.key] as [number, number];
        return row(
          c.key,
          c.label,
          c.unit,
          c.height,
          lab.drivers.map((d) => {
            const ys = c.get(d);
            if (!ys) return null;
            return <path key={d.code} d={pathFor(d.samples.s, ys, L, c.height, lo, hi, c.step)} fill="none" stroke={colors[d.code]} strokeWidth={1.6} vectorEffect="non-scaling-stroke" strokeOpacity={0.9} />;
          }),
          c.key === "speed" ? <span className="block normal-case tracking-normal text-neutral-600 mt-1">{Math.round(lo)}–{Math.round(hi)}</span> : null,
        );
      })}
      {Object.keys(lab.delta_to_reference).length > 0 &&
        row(
          "delta",
          `Delta to ${lab.reference_driver}`,
          "s, + = slower",
          90,
          <>
            <line x1={0} x2={W} y1={45} y2={45} stroke="#fff" strokeOpacity={0.2} vectorEffect="non-scaling-stroke" />
            {Object.entries(lab.delta_to_reference).map(([code, tr]) => (
              <path key={code} d={pathFor(tr.s, tr.delta.map((v) => -v), L, 90, deltaRange[0], deltaRange[1])} fill="none" stroke={colors[code]} strokeWidth={1.8} vectorEffect="non-scaling-stroke" />
            ))}
          </>,
          <span className="block normal-case tracking-normal text-neutral-600 mt-1">±{deltaRange[1].toFixed(2)}s</span>,
        )}
      <div className="flex gap-2">
        <div className="w-24 shrink-0" />
        <div className="flex-1 relative h-4 font-mono text-[9px] text-neutral-500">
          {lab.track.corners.map((c) => (
            <span key={`${c.number}${c.letter}`} className="absolute -translate-x-1/2" style={{ left: `${(c.s_m / L) * 100}%` }}>
              T{c.number}
              {c.letter}
            </span>
          ))}
        </div>
      </div>
      <p className="pl-[104px] font-mono text-[10px] text-neutral-600">
        x-axis: distance along the lap (0 – {(L / 1000).toFixed(3)} km). Drag on any trace to scrub; the cursor follows {followed.code}.
      </p>
    </div>
  );
}

// --- comparison -----------------------------------------------------------------------

export function Comparison({ lab, colors }: { lab: LabPayload; colors: Record<string, string> }) {
  const A = lab.drivers[0];
  const others = lab.drivers.slice(1);
  const [bCode, setB] = useState(others[0]?.code ?? "");
  useEffect(() => setB(others[0]?.code ?? ""), [lab]); // eslint-disable-line react-hooks/exhaustive-deps
  const B = lab.drivers.find((d) => d.code === bCode);
  if (!B) return <p className="font-mono text-xs text-neutral-500">Select at least two drivers to compare.</p>;

  // Speed difference at the same track position (B − A).
  const grid = Array.from({ length: 200 }, (_, i) => (i / 199) * lab.track.length_m);
  const speedAt = (d: LabDriver, s: number) => {
    const ss = d.samples.s;
    let k = 0;
    while (k < ss.length - 2 && ss[k + 1] < s) k++;
    const u = Math.min(1, Math.max(0, (s - ss[k]) / Math.max(1e-6, ss[k + 1] - ss[k])));
    return d.samples.speed[k] + (d.samples.speed[k + 1] - d.samples.speed[k]) * u;
  };
  const dv = grid.map((s) => speedAt(B, s) - speedAt(A, s));
  const m = Math.max(5, ...dv.map(Math.abs));
  const dvPath = grid.map((s, i) => `${i ? "L" : "M"}${((s / lab.track.length_m) * W).toFixed(1)},${(40 - (dv[i] / m) * 36).toFixed(1)}`).join("");

  const rows = lab.corners.map((c) => {
    const a = c.drivers[A.code];
    const b = c.drivers[B.code];
    const seg = a?.segment_s != null && b?.segment_s != null ? b.segment_s - a.segment_s : null;
    return { c, a, b, seg };
  });
  const gains = rows.filter((r) => r.seg != null).sort((x, y) => x.seg! - y.seg!);
  const fmt = (v: number | null | undefined, d = 0, suffix = "") => (v == null ? "—" : `${v.toFixed(d)}${suffix}`);
  const diff = (a: number | null | undefined, b: number | null | undefined, d = 0) =>
    a == null || b == null ? "—" : `${b - a >= 0 ? "+" : ""}${(b - a).toFixed(d)}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
        <span className="px-2 py-1 text-black font-bold" style={{ background: colors[A.code] }}>{A.code}</span>
        <span className="text-neutral-500">vs</span>
        {others.map((o) => (
          <button key={o.code} onClick={() => setB(o.code)} className={`px-2 py-1 border font-bold ${o.code === bCode ? "text-black" : "text-neutral-300 border-edge"}`} style={o.code === bCode ? { background: colors[o.code], borderColor: colors[o.code] } : undefined}>
            {o.code}
          </button>
        ))}
        <span className="ml-auto text-neutral-400">
          Lap: <span className="text-neutral-100">{fmtLap(A.best_lap_s)}</span> vs <span className="text-neutral-100">{fmtLap(B.best_lap_s)}</span> ·{" "}
          <span className={B.best_lap_s > A.best_lap_s ? "text-[#ff6b6b]" : "text-[#3ddc84]"}>{diff(A.best_lap_s, B.best_lap_s, 3)}s</span>
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {[0, 1, 2].map((i) => {
          const a = A.sectors_s[i];
          const b = B.sectors_s[i];
          const d = a != null && b != null ? b - a : null;
          return (
            <div key={i} className="bg-black/30 border border-white/5 p-2 font-mono">
              <div className="text-[10px] text-neutral-500">SECTOR {i + 1}</div>
              <div className="text-sm tabular-nums text-neutral-200">
                <span style={{ color: sectorColor(A.sector_flags[i]) }}>{fmt(a, 3)}</span>
                <span className="text-neutral-600"> / </span>
                <span style={{ color: sectorColor(B.sector_flags[i]) }}>{fmt(b, 3)}</span>
              </div>
              <div className={`text-xs tabular-nums ${d == null ? "text-neutral-500" : d > 0 ? "text-[#ff6b6b]" : "text-[#3ddc84]"}`}>
                {d == null ? "—" : `${B.code} ${d > 0 ? "+" : ""}${d.toFixed(3)}s`}
              </div>
            </div>
          );
        })}
      </div>

      <div>
        <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-neutral-500 mb-1">
          Speed at the same track position: {B.code} − {A.code} (±{m.toFixed(0)} km/h)
        </div>
        <svg viewBox={`0 0 ${W} 80`} preserveAspectRatio="none" className="w-full h-20 bg-black/25 border border-white/5">
          <line x1={0} x2={W} y1={40} y2={40} stroke="#fff" strokeOpacity={0.2} vectorEffect="non-scaling-stroke" />
          {lab.track.corners.map((c) => (
            <line key={`${c.number}${c.letter}`} x1={(c.s_m / lab.track.length_m) * W} x2={(c.s_m / lab.track.length_m) * W} y1={0} y2={80} stroke="#fff" strokeOpacity={0.06} vectorEffect="non-scaling-stroke" />
          ))}
          <path d={dvPath} fill="none" stroke={colors[B.code]} strokeWidth={1.8} vectorEffect="non-scaling-stroke" />
        </svg>
      </div>

      {rows.length > 0 && (
        <div className="grid md:grid-cols-2 gap-3 font-mono text-xs">
          <div className="bg-black/30 border border-white/5 p-2">
            <div className="text-[10px] text-neutral-500 mb-1">WHERE {B.code} GAINS</div>
            {gains.filter((r) => r.seg! < 0).slice(0, 3).map((r) => (
              <div key={r.c.number + r.c.letter} className="flex justify-between text-[#3ddc84]"><span>T{r.c.number}{r.c.letter}</span><span>{r.seg!.toFixed(3)}s</span></div>
            ))}
            {!gains.some((r) => r.seg! < 0) && <div className="text-neutral-500">Nowhere — {A.code} is quicker in every corner segment.</div>}
          </div>
          <div className="bg-black/30 border border-white/5 p-2">
            <div className="text-[10px] text-neutral-500 mb-1">WHERE {B.code} LOSES</div>
            {[...gains].reverse().filter((r) => r.seg! > 0).slice(0, 3).map((r) => (
              <div key={r.c.number + r.c.letter} className="flex justify-between text-[#ff6b6b]"><span>T{r.c.number}{r.c.letter}</span><span>+{r.seg!.toFixed(3)}s</span></div>
            ))}
          </div>
          {(B.weaknesses ?? []).length > 0 && (
            <div className="md:col-span-2 bg-black/30 border border-white/5 p-2 space-y-1">
              <div className="text-[10px] text-neutral-500">WHY (measured mechanics, from the telemetry)</div>
              {B.weaknesses!.map((w) => (
                <div key={w.corner} className="text-neutral-300">
                  <span className="text-neutral-500">{w.corner}:</span> {w.suggestion}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full font-mono text-[11px] tabular-nums">
            <thead className="text-neutral-500 text-[10px]">
              <tr className="border-b border-edge">
                <th className="text-left py-1 pr-2">Corner</th>
                <th className="text-right px-2">Segment Δ</th>
                <th className="text-right px-2">Brake point ({A.code}/{B.code})</th>
                <th className="text-right px-2">Apex km/h</th>
                <th className="text-right px-2">Full throttle at</th>
                <th className="text-right px-2" title="Lateral position at the apex relative to the reference line; + = left. Within ±1-2 m is GPS noise.">Apex line (m)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ c, a, b, seg }) => (
                <tr key={c.number + c.letter} className="border-b border-white/5">
                  <td className="py-1 pr-2 text-neutral-300">
                    T{c.number}
                    {c.letter} <span className="text-neutral-600">{c.direction} {c.angle_deg.toFixed(0)}°</span>
                  </td>
                  <td className={`text-right px-2 ${seg == null ? "" : seg > 0 ? "text-[#ff6b6b]" : "text-[#3ddc84]"}`}>{seg == null ? "—" : `${seg > 0 ? "+" : ""}${seg.toFixed(3)}`}</td>
                  <td className="text-right px-2 text-neutral-300">
                    {fmt(a?.brake_m)} / {fmt(b?.brake_m)} <span className="text-neutral-500">({diff(a?.brake_m, b?.brake_m)} m)</span>
                  </td>
                  <td className="text-right px-2 text-neutral-300">
                    {fmt(a?.apex_kmh)} / {fmt(b?.apex_kmh)} <span className="text-neutral-500">({diff(a?.apex_kmh, b?.apex_kmh)})</span>
                  </td>
                  <td className="text-right px-2 text-neutral-300">
                    {fmt(a?.full_throttle_m)} / {fmt(b?.full_throttle_m)} <span className="text-neutral-500">({diff(a?.full_throttle_m, b?.full_throttle_m)} m)</span>
                  </td>
                  <td className="text-right px-2 text-neutral-300">
                    {fmt(a?.apex_offset_m, 1)} / {fmt(b?.apex_offset_m, 1)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 font-mono text-[10px] text-neutral-600">
            Brake point = first brake-on sample (m from the line; later is higher). Full throttle = first sample at ≥95% after the apex (earlier is lower).
            Segment Δ = time from the midpoint before the corner to the midpoint after it.
          </p>
        </div>
      )}
    </div>
  );
}
