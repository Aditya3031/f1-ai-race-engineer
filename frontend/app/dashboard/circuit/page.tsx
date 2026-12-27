"use client";

/**
 * 3D LAB: the selected Grand Prix's circuit in 3D with each chosen driver's
 * fastest lap — cars, driven lines, six camera modes, synced telemetry and a
 * head-to-head comparison. Season and Grand Prix come from the shared
 * session bar; session (qualifying / race) and drivers are chosen here.
 */
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import Panel from "@/components/Panel";
import { useDashboard } from "@/components/dashboard/DashboardContext";
import { Comparison, LapCards, LiveReadouts, TelemetryTraces } from "@/components/lab/LabPanels";
import { Playback } from "@/components/lab/playback";
import type { CameraMode, LineMode } from "@/components/lab/CircuitScene";
import { driverColor, fetchLab, fmtLap, type LabPayload } from "@/lib/lab";

const CircuitScene = dynamic(() => import("@/components/lab/CircuitScene"), {
  ssr: false,
  loading: () => <SceneMessage text="Loading 3D engine…" />,
});

const MODES: { key: CameraMode; label: string; hint: string }[] = [
  { key: "bird", label: "Bird's-eye", hint: "Whole circuit, orbit with the mouse" },
  { key: "chase", label: "Chase", hint: "Behind the followed car" },
  { key: "pov", label: "Onboard", hint: "Driver's eye view" },
  { key: "trackside", label: "Trackside", hint: "TV cameras at each corner" },
  { key: "corner", label: "Corner", hint: "Fixed view of one corner" },
  { key: "free", label: "Free", hint: "Orbit, pan and zoom anywhere" },
];
const SPEEDS = [0.25, 0.5, 1, 2, 4];
const FIRST_LAB_YEAR = 2023;

function SceneMessage({ text, sub }: { text: string; sub?: React.ReactNode }) {
  return (
    <div className="absolute inset-0 grid place-items-center bg-[radial-gradient(ellipse_at_center,#14141d,#07070b)]">
      <div className="text-center px-6">
        <div className="font-mono text-xs uppercase tracking-[0.3em] text-neutral-400">{text}</div>
        {sub && <div className="mt-3 font-mono text-[11px] text-neutral-500 max-w-md mx-auto">{sub}</div>}
      </div>
    </div>
  );
}

export default function CircuitLabPage() {
  const d = useDashboard();
  const [session, setSession] = useState<"Q" | "R">("Q");
  const [picked, setPicked] = useState<string[]>([]);
  const [lab, setLab] = useState<LabPayload | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<CameraMode>("bird");
  const [follow, setFollow] = useState("");
  const [cornerIdx, setCornerIdx] = useState(0);
  const [lineMode, setLineMode] = useState<LineMode>("phase");
  const [reveal, setReveal] = useState(false);
  const [quality, setQuality] = useState<"high" | "low">("high");
  const playback = useRef(new Playback()).current;
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const scrubRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);

  const tooOld = d.year < FIRST_LAB_YEAR;

  // New Grand Prix or session: start again from the three fastest.
  useEffect(() => setPicked([]), [d.year, d.round, session]);

  useEffect(() => {
    if (d.round === null || tooOld) return;
    let cancelled = false;
    setStatus("Fetching laps, car positions and telemetry…");
    setError(null);
    fetchLab(d.year, d.round, session, picked)
      .then((res) => {
        if (cancelled) return;
        setLab(res);
        setFollow((f) => (res.drivers.some((x) => x.code === f) ? f : res.drivers[0].code));
        setCornerIdx(0);
        playback.set(0);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setStatus(null));
    return () => {
      cancelled = true;
    };
  }, [d.year, d.round, session, picked, tooOld, playback]);

  const colors = useMemo(() => {
    if (!lab) return {};
    return Object.fromEntries(lab.drivers.map((x, i) => [x.code, driverColor(x, i, lab.drivers)]));
  }, [lab]);

  useEffect(() => {
    playback.playing = playing;
  }, [playing, playback]);
  useEffect(() => {
    playback.speed = speed;
  }, [speed, playback]);
  useEffect(
    () =>
      playback.subscribe((t) => {
        if (scrubRef.current && document.activeElement !== scrubRef.current) scrubRef.current.value = String(t);
        if (timeRef.current) timeRef.current.textContent = fmtLap(t);
      }),
    [playback],
  );

  const toggleDriver = (code: string) => {
    const current = lab ? lab.drivers.map((x) => x.code) : [];
    const base = picked.length ? picked : current;
    const next = base.includes(code) ? base.filter((c) => c !== code) : [...base, code].slice(-4);
    if (next.length) setPicked(next);
  };

  if (d.round === null) {
    return (
      <div className="brackets border border-edge bg-panel/60 p-16 text-center font-mono text-xs uppercase tracking-[0.25em] text-neutral-600">
        Pick a season and Grand Prix to begin
      </div>
    );
  }

  const selected = lab?.drivers.map((x) => x.code) ?? [];
  const corner = lab?.track.corners[cornerIdx];

  return (
    <div className="space-y-4">
      {/* session + drivers */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex border border-edge">
          {(["Q", "R"] as const).map((s) => (
            <button
              key={s}
              onClick={() => setSession(s)}
              className={`px-3 py-1.5 font-display font-semibold uppercase tracking-[0.15em] text-xs ${session === s ? "bg-signal text-white" : "text-neutral-400 hover:text-white"}`}
            >
              {s === "Q" ? "Qualifying" : "Race"}
            </button>
          ))}
        </div>
        {lab && !tooOld && (
          <div className="flex flex-wrap gap-1">
            {lab.drivers_available.map((x) => {
              const on = selected.includes(x.code);
              return (
                <button
                  key={x.code}
                  onClick={() => toggleDriver(x.code)}
                  title={`${x.name ?? x.code} · ${fmtLap(x.best_lap_s)}`}
                  className={`px-1.5 py-0.5 font-mono text-[11px] border transition-colors ${on ? "text-black font-bold" : "text-neutral-400 border-edge hover:text-white"}`}
                  style={on ? { background: colors[x.code] ?? x.team_color ?? "#fff", borderColor: colors[x.code] ?? x.team_color ?? "#fff" } : { borderLeft: `3px solid ${x.team_color ?? "#555"}` }}
                >
                  {x.code}
                </button>
              );
            })}
            <span className="font-mono text-[10px] text-neutral-600 self-center ml-1">up to 4 · sorted by best lap</span>
          </div>
        )}
      </div>

      {/* viewport */}
      <div className="relative border border-edge bg-black h-[72vh] min-h-[520px] overflow-hidden">
        {tooOld ? (
          <SceneMessage
            text={`3D lab: ${FIRST_LAB_YEAR} onwards`}
            sub={
              <>
                Car positions and telemetry are public from {FIRST_LAB_YEAR}. {d.year} has lap times only (they power the Race and Driver
                views). Pick a {FIRST_LAB_YEAR}+ season in the bar above.
                <button onClick={() => d.setYear(2026)} className="block mx-auto mt-4 px-3 py-1.5 bg-signal text-white uppercase tracking-[0.2em]">
                  Open 2026
                </button>
              </>
            }
          />
        ) : error && !lab ? (
          <SceneMessage text="Could not build this circuit" sub={error} />
        ) : !lab ? (
          <SceneMessage text={status ?? "Loading…"} sub="The first load of a session downloads its position feed; it is cached afterwards." />
        ) : (
          <>
            <CircuitScene
              lab={lab}
              colors={colors}
              playback={playback}
              mode={mode}
              follow={follow}
              cornerIdx={cornerIdx}
              lineMode={lineMode}
              revealLines={reveal}
              quality={quality}
            />
            {/* top-left: what is on screen */}
            <div className="absolute top-3 left-3 pointer-events-none">
              <div className="font-display font-black italic text-xl text-white drop-shadow">{lab.event_name.toUpperCase()}</div>
              <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-neutral-300 drop-shadow">
                {lab.year} · {lab.session === "Q" ? "Qualifying" : "Race"} · fastest laps · {(lab.track.length_m / 1000).toFixed(3)} km
              </div>
              <div className="font-mono text-[10px] text-neutral-400 mt-0.5 drop-shadow">Data: {lab.source}</div>
              {status && <div className="mt-1 font-mono text-[10px] text-cyan animate-pulse">{status}</div>}
              {error && <div className="mt-1 font-mono text-[10px] text-signal max-w-xs pointer-events-auto">{error}</div>}
            </div>
            {/* top-right: cameras */}
            <div className="absolute top-3 right-3 flex flex-col items-end gap-1.5">
              <div className="flex flex-wrap justify-end gap-1 bg-black/55 backdrop-blur border border-white/10 p-1">
                {MODES.map((m) => (
                  <button
                    key={m.key}
                    title={m.hint}
                    onClick={() => setMode(m.key)}
                    className={`px-2 py-1 font-mono text-[10px] uppercase tracking-[0.12em] ${mode === m.key ? "bg-white text-black" : "text-neutral-300 hover:text-white"}`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              {mode === "corner" && (
                <div className="flex flex-wrap justify-end gap-1 max-w-[360px] bg-black/55 backdrop-blur border border-white/10 p-1">
                  {lab.track.corners.map((c, i) => (
                    <button key={i} onClick={() => setCornerIdx(i)} className={`px-1.5 py-0.5 font-mono text-[10px] ${i === cornerIdx ? "bg-white text-black" : "text-neutral-300"}`}>
                      T{c.number}
                      {c.letter}
                    </button>
                  ))}
                </div>
              )}
              {["chase", "pov", "trackside", "free"].includes(mode) && (
                <div className="flex gap-1 bg-black/55 backdrop-blur border border-white/10 p-1">
                  <span className="font-mono text-[10px] text-neutral-500 self-center px-1">FOLLOW</span>
                  {lab.drivers.map((x) => (
                    <button key={x.code} onClick={() => setFollow(x.code)} className={`px-1.5 py-0.5 font-mono text-[10px] font-bold ${follow === x.code ? "text-black" : "text-neutral-300"}`} style={follow === x.code ? { background: colors[x.code] } : undefined}>
                      {x.code}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex gap-1 bg-black/55 backdrop-blur border border-white/10 p-1 font-mono text-[10px]">
                <span className="text-neutral-500 self-center px-1">LINES</span>
                {(["phase", "team", "off"] as LineMode[]).map((lm) => (
                  <button key={lm} onClick={() => setLineMode(lm)} className={`px-1.5 py-0.5 uppercase ${lineMode === lm ? "bg-white text-black" : "text-neutral-300"}`}>
                    {lm === "phase" ? "brake/throttle" : lm === "team" ? "driver" : "off"}
                  </button>
                ))}
                <button onClick={() => setReveal((r) => !r)} className={`px-1.5 py-0.5 uppercase ${reveal ? "bg-white text-black" : "text-neutral-300"}`} title="Draw each line as the car drives it">
                  trace
                </button>
                <button onClick={() => setQuality((q) => (q === "high" ? "low" : "high"))} className="px-1.5 py-0.5 uppercase text-neutral-300" title="Toggle ambient occlusion and high-DPI rendering">
                  {quality === "high" ? "HQ" : "fast"}
                </button>
              </div>
              {lineMode === "phase" && (
                <div className="flex gap-2 bg-black/55 border border-white/10 px-2 py-1 font-mono text-[9px] text-neutral-300">
                  <span><i className="inline-block w-2 h-2 bg-[#ff3b30] mr-1" />braking</span>
                  <span><i className="inline-block w-2 h-2 bg-[#ffb020] mr-1" />lift / part throttle</span>
                  <span><i className="inline-block w-2 h-2 bg-[#3ddc84] mr-1" />full throttle</span>
                </div>
              )}
            </div>
            {/* left: live readouts */}
            <div className="absolute left-3 top-24 hidden md:block">
              <LiveReadouts lab={lab} colors={colors} playback={playback} />
            </div>
            {mode === "corner" && corner && (
              <div className="absolute right-3 bottom-16 bg-black/60 backdrop-blur border border-white/10 p-2 font-mono text-[10px] text-neutral-300 w-[280px]">
                <div className="text-white font-bold mb-1">
                  T{corner.number}
                  {corner.letter} · {corner.direction === "L" ? "left" : "right"} · {corner.angle_deg.toFixed(0)}°
                </div>
                {lab.corners[cornerIdx] &&
                  Object.entries(lab.corners[cornerIdx].drivers).map(([code, m]) => (
                    <div key={code} className="flex gap-2 tabular-nums">
                      <span className="w-8 font-bold" style={{ color: colors[code] }}>{code}</span>
                      <span>apex {m.apex_kmh ?? "—"} km/h</span>
                      <span className="ml-auto">brake @{m.brake_m?.toFixed(0) ?? "—"} m</span>
                    </div>
                  ))}
                <div className="text-neutral-500 mt-1">Dots on the track mark each driver&apos;s slowest point.</div>
              </div>
            )}
            {/* bottom: transport */}
            <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/85 to-transparent px-3 pt-6 pb-2 flex items-center gap-3">
              <button onClick={() => setPlaying((p) => !p)} className="w-9 h-9 grid place-items-center bg-white text-black font-bold" aria-label={playing ? "Pause" : "Play"}>
                {playing ? "❚❚" : "▶"}
              </button>
              <button onClick={() => playback.set(0)} className="font-mono text-[10px] text-neutral-300 hover:text-white uppercase">restart</button>
              <input
                ref={scrubRef}
                type="range"
                min={0}
                max={Math.max(...lab.drivers.map((x) => x.best_lap_s))}
                step={0.01}
                defaultValue={0}
                onChange={(e) => {
                  setPlaying(false);
                  playback.set(Number(e.target.value));
                }}
                className="flex-1 accent-[#e10600]"
                aria-label="Lap time"
              />
              <span ref={timeRef} className="font-mono text-sm text-white tabular-nums w-20 text-right">0.000</span>
              <div className="flex">
                {SPEEDS.map((s) => (
                  <button key={s} onClick={() => setSpeed(s)} className={`px-1.5 py-1 font-mono text-[10px] ${speed === s ? "bg-white text-black" : "text-neutral-400"}`}>
                    {s}×
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>

      {lab && !tooOld && (
        <>
          <LapCards lab={lab} colors={colors} follow={follow} setFollow={setFollow} />
          <div className="grid gap-4 2xl:grid-cols-[1.4fr_1fr] items-start [&>*]:min-w-0">
            <Panel title="Telemetry · synced to the replay">
              <TelemetryTraces lab={lab} colors={colors} playback={playback} follow={follow} />
            </Panel>
            <Panel title="Head to head">
              <Comparison lab={lab} colors={colors} />
            </Panel>
          </div>
          <Panel title="What is measured and what is modelled">
            <div className="grid md:grid-cols-3 gap-4 font-mono text-[11px] leading-relaxed">
              <div>
                <div className="text-[#3ddc84] mb-1">MEASURED</div>
                {lab.availability.measured.map((m) => <div key={m} className="text-neutral-300">· {m}</div>)}
              </div>
              <div>
                <div className="text-[#ffb020] mb-1">MODELLED</div>
                {lab.availability.modelled.map((m) => <div key={m} className="text-neutral-300">· {m}</div>)}
                <div className="text-neutral-300">· car models are generic shapes in team colours</div>
                <div className="text-neutral-300">· cars are placed between ~4 Hz samples with a smooth spline</div>
                <div className="text-neutral-300">· the coloured lines show where each driver brakes and accelerates, not which line they took</div>
              </div>
              <div>
                <div className="text-signal mb-1">LIMITS</div>
                {lab.availability.limits.map((m) => <div key={m} className="text-neutral-300">· {m}</div>)}
                <div className="text-neutral-300">· each car shows its own fastest lap; they all start together, so gaps on screen are lap-time gaps</div>
              </div>
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}
