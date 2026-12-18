"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api, type DriverResult, type DuelDriver, type DuelResponse, type TelemetrySample } from "@/lib/api";
import Panel from "./Panel";

const W = 560;
const H = 380;
const PAD = 30;

function fmtLapTime(s: number | null): string {
  if (s === null) return "—";
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(3).padStart(6, "0")}`;
}

function lerpAt(samples: TelemetrySample[], t: number, key: "x" | "y"): number {
  if (t <= samples[0].t) return samples[0][key];
  const last = samples[samples.length - 1];
  if (t >= last.t) return last[key];
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const f = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
  return a[key] + f * (b[key] - a[key]);
}

/** Distinct mark per driver so teammates (same colour) stay tellable apart. */
function Mark({ shape, x, y, color }: { shape: number; x: number; y: number; color: string }) {
  switch (shape % 4) {
    case 0:
      return <circle cx={x} cy={y} r={6.5} fill={color} stroke="#fff" strokeWidth={1.5} />;
    case 1:
      return <circle cx={x} cy={y} r={6} fill="#0a0a0f" stroke={color} strokeWidth={2.5} />;
    case 2:
      return <rect x={x - 5.5} y={y - 5.5} width={11} height={11} fill={color} stroke="#fff" strokeWidth={1.2} />;
    default:
      return (
        <polygon
          points={`${x},${y - 7} ${x + 6.5},${y + 5} ${x - 6.5},${y + 5}`}
          fill={color}
          stroke="#fff"
          strokeWidth={1.2}
        />
      );
  }
}

/**
 * Fastest-lap duel: pick 2-4 drivers, replay their best laps together on the
 * circuit with per-driver marks, and read corner-by-corner strengths,
 * weaknesses and what the quicker driver is doing differently.
 */
export default function DuelPanel({
  year,
  round,
  results,
}: {
  year: number;
  round: number;
  results: DriverResult[];
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [session, setSession] = useState<"R" | "Q">("R");
  const [data, setData] = useState<DuelResponse | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [clock, setClock] = useState(0);
  const [playing, setPlaying] = useState(true);
  const rafRef = useRef(0);
  const lastRef = useRef<number | null>(null);

  // Reset on session change.
  useEffect(() => {
    setSelected([]);
    setData(null);
    setStatus(null);
  }, [year, round]);

  const toggle = (code: string) =>
    setSelected((cur) =>
      cur.includes(code) ? cur.filter((c) => c !== code) : cur.length >= 4 ? cur : [...cur, code]
    );

  const compare = () => {
    setStatus("Comparing fastest laps… (first telemetry load per session ~1-2 min)");
    setData(null);
    api
      .duel(year, round, selected, session)
      .then((d) => {
        setData(d);
        setStatus(null);
        setClock(0);
      })
      .catch((e) => setStatus(`Duel unavailable: ${e.message}`));
  };

  const geo = useMemo(() => {
    const ref = data?.drivers[0]?.samples;
    if (!ref || ref.length < 2) return null;
    const xs = ref.map((p) => p.x);
    const ys = ref.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const scale = Math.min((W - 2 * PAD) / (maxX - minX || 1), (H - 2 * PAD) / (maxY - minY || 1));
    const ox = (W - (maxX - minX) * scale) / 2;
    const oy = (H - (maxY - minY) * scale) / 2;
    const px = (x: number) => ox + (x - minX) * scale;
    const py = (y: number) => H - (oy + (y - minY) * scale);
    const path =
      ref.map((p, i) => `${i === 0 ? "M" : "L"}${px(p.x).toFixed(1)} ${py(p.y).toFixed(1)}`).join(" ") + " Z";
    return { px, py, path };
  }, [data]);

  const duration = useMemo(
    () =>
      Math.max(
        1,
        ...(data?.drivers.map((d) => d.lap_time_s ?? d.samples[d.samples.length - 1]?.t ?? 0) ?? [1])
      ),
    [data]
  );

  useEffect(() => {
    if (!playing || !data) return;
    const step = (ts: number) => {
      const dt = lastRef.current === null ? 0 : (ts - lastRef.current) / 1000;
      lastRef.current = ts;
      setClock((c) => (c > duration + 1 ? 0 : c + dt * 4));
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafRef.current);
      lastRef.current = null;
    };
  }, [playing, data, duration]);

  const colorOf = (d: DuelDriver) => d.team_color ?? "#2ee6d6";

  return (
    <Panel title={`Fastest Lap Duel${data ? ` — ${data.event_name}` : ""}`}>
      {/* driver picker */}
      <div className="flex flex-wrap gap-1.5 mb-3">
        {results.map((r) => (
          <button
            key={r.driver_code}
            onClick={() => toggle(r.driver_code)}
            className={`font-mono text-xs px-2 py-1 border transition-colors ${
              selected.includes(r.driver_code)
                ? "border-neutral-300 text-neutral-100 bg-edge/60"
                : "border-edge text-neutral-500 hover:text-neutral-300"
            }`}
          >
            <span
              className="inline-block w-1 h-3 mr-1.5 align-middle"
              style={{ backgroundColor: r.team_color ?? "#666" }}
            />
            {r.driver_code}
          </button>
        ))}
        <button
          onClick={() => setSession((s) => (s === "R" ? "Q" : "R"))}
          className="font-mono text-xs px-2 py-1 border border-edge text-neutral-400 hover:text-neutral-200 ml-2"
          title="Toggle race / qualifying fastest laps"
        >
          {session === "R" ? "RACE" : "QUALI"}
        </button>
        <button
          onClick={compare}
          disabled={selected.length < 2}
          className="btn-signal !px-4 !py-1 !text-xs disabled:opacity-30 disabled:cursor-not-allowed"
        >
          Duel {selected.length >= 2 ? `(${selected.length})` : ""}
        </button>
      </div>

      {status && <p className="font-mono text-xs text-cyan animate-pulse mb-2">{status}</p>}
      {!data && !status && (
        <p className="text-sm text-neutral-500">
          Pick 2–4 drivers and hit DUEL to replay their fastest laps together with
          corner-by-corner analysis.
        </p>
      )}

      {data && geo && (
        <>
          {/* legend + controls */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-2 font-mono text-xs">
            {data.drivers.map((d, i) => (
              <span key={d.driver_code} className="flex items-center gap-1.5 text-neutral-300">
                <svg width={16} height={16}>
                  <Mark shape={i} x={8} y={8} color={colorOf(d)} />
                </svg>
                {d.driver_code} L{d.lap_number} · {fmtLapTime(d.lap_time_s)}
              </span>
            ))}
            <span className="ml-auto flex items-center gap-2">
              <span className="text-neutral-600">{Math.min(clock, duration).toFixed(1)}s</span>
              <button
                onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? "Pause replay" : "Play replay"}
                className="border border-edge px-1.5 py-0.5 text-neutral-300 hover:border-neutral-500 w-8"
              >
                {playing ? "❚❚" : "▶"}
              </button>
            </span>
          </div>

          {/* the circuit with everyone on it */}
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full">
            <path d={geo.path} fill="none" stroke="#1a1a24" strokeWidth={14} strokeLinejoin="round" />
            <path d={geo.path} fill="none" stroke="#4a4a5c" strokeWidth={1.4} strokeLinejoin="round" />
            {data.corners.map((c) => (
              <g key={`${c.number}${c.letter}`}>
                <circle cx={geo.px(c.x)} cy={geo.py(c.y)} r={2} fill="#6a6a7a" />
                <text
                  x={geo.px(c.x)}
                  y={geo.py(c.y) - 7}
                  textAnchor="middle"
                  className="fill-neutral-500"
                  fontSize={9}
                  fontFamily="monospace"
                >
                  {c.number}
                  {c.letter}
                </text>
              </g>
            ))}
            {data.drivers.map((d, i) => {
              const t = Math.min(clock, d.lap_time_s ?? duration);
              return (
                <Mark
                  key={d.driver_code}
                  shape={i}
                  x={geo.px(lerpAt(d.samples, t, "x"))}
                  y={geo.py(lerpAt(d.samples, t, "y"))}
                  color={colorOf(d)}
                />
              );
            })}
          </svg>

          {/* per-corner times */}
          <div className="overflow-x-auto mt-3">
            <table className="w-full font-mono text-[11px]">
              <thead>
                <tr className="text-neutral-600">
                  <th className="text-left py-1 pr-2 font-normal">CORNER</th>
                  {data.corners.map((c) => (
                    <th key={`${c.number}${c.letter}`} className="px-1.5 font-normal">
                      T{c.number}
                      {c.letter}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.drivers.map((d) => (
                  <tr key={d.driver_code} className="border-t border-edge/60">
                    <td className="py-1 pr-2 text-neutral-300">{d.driver_code}</td>
                    {data.corners.map((c) => {
                      const t = c.times[d.driver_code];
                      const best = c.best_driver === d.driver_code;
                      return (
                        <td
                          key={`${c.number}${c.letter}`}
                          className={`px-1.5 text-center ${best ? "text-lime" : "text-neutral-500"}`}
                        >
                          {t !== undefined ? t.toFixed(2) : "—"}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* coaching notes */}
          <div className="grid sm:grid-cols-2 gap-3 mt-4">
            {data.drivers.map((d, i) => (
              <div key={d.driver_code} className="border border-edge/70 p-3">
                <div className="flex items-center gap-2 mb-2 font-mono text-xs">
                  <svg width={14} height={14}>
                    <Mark shape={i} x={7} y={7} color={colorOf(d)} />
                  </svg>
                  <span className="text-neutral-100">{d.driver_code}</span>
                  <span className="text-neutral-600">
                    strong: {d.strengths.length ? d.strengths.join(" ") : "—"}
                  </span>
                </div>
                {d.weaknesses.length === 0 ? (
                  <p className="text-xs text-neutral-500 font-mono">
                    No corner losses above 0.06s — benchmark lap.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {d.weaknesses.map((w) => (
                      <li key={w.corner} className="text-xs text-neutral-400 leading-relaxed">
                        <span className="text-signal font-mono">{w.corner}</span>{" "}
                        <span className="text-neutral-600 font-mono">({w.delta_s.toFixed(2)}s)</span>{" "}
                        {w.suggestion}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </Panel>
  );
}
